import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  loadStudentSourceNames,
  parseCurationArgs,
  persistCurationPauses,
  validateFocusBackup,
} from "../../../scripts/curate-student-sources";
import type { Database } from "../database.types";

type Db = SupabaseClient<Database>;

describe("student-source CLI validation and evidence loading", () => {
  it("loads evidence beyond the first 1,000 rows", async () => {
    const ranges: Array<[number, number]> = [];
    const first = Array.from({ length: 1000 }, (_, index) => ({
      id: `job-${index}`,
      source_name: "First Employer",
    }));
    const db = {
      from: () => ({
        select: () => ({
          contains: () => ({
            order: () => ({
              range: async (from: number, to: number) => {
                ranges.push([from, to]);
                return {
                  data: from === 0 ? first : [{ id: "job-1000", source_name: "Later Employer" }],
                  error: null,
                };
              },
            }),
          }),
        }),
      }),
    } as unknown as Db;

    await expect(loadStudentSourceNames(db)).resolves.toEqual(
      expect.arrayContaining(["First Employer", "Later Employer"]),
    );
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("accepts only the supported CLI forms", () => {
    expect(parseCurationArgs([])).toEqual({ mode: "dry-run" });
    expect(parseCurationArgs(["--apply"])).toEqual({ mode: "apply" });
    expect(parseCurationArgs(["--restore", "backup.json"])).toEqual({
      mode: "restore",
      file: "backup.json",
    });
    expect(() => parseCurationArgs(["--unexpected"])).toThrow("Usage:");
    expect(() => parseCurationArgs(["--apply", "--restore", "backup.json"])).toThrow("Usage:");
    expect(() => parseCurationArgs(["--restore"])).toThrow("Usage:");
  });

  it("validates every restored ID before writing", () => {
    expect(validateFocusBackup({ pauseIds: [] })).toEqual([]);
    expect(validateFocusBackup({ pauseIds: ["87388519-c52b-4938-a58d-7d24b1377b58"] })).toEqual([
      "87388519-c52b-4938-a58d-7d24b1377b58",
    ]);
    expect(() => validateFocusBackup(null)).toThrow("Invalid student-focus backup");
    expect(() => validateFocusBackup({ pauseIds: ["not-a-uuid"] })).toThrow(
      "Invalid student-focus backup",
    );
    expect(() => validateFocusBackup({ pauseIds: [null] })).toThrow("Invalid student-focus backup");
  });
});

describe("student-source catalog recovery", () => {
  it("rolls back only confirmed pauses and preserves failure and backup evidence", async () => {
    const ids = Array.from({ length: 60 }, (_, index) => `company-${index}`);
    const updates: boolean[] = [];
    const batchSizes: number[] = [];
    const backups: string[][] = [];
    const releases: string[] = [];
    const db = {
      from: () => ({
        update: (payload: { is_active: boolean }) => ({
          in: (_field: string, batch: string[]) => ({
            eq: () => ({
              select: async () => {
                batchSizes.push(batch.length);
                updates.push(payload.is_active);
                return { data: batch.map((id) => ({ id })), error: null };
              },
            }),
          }),
        }),
      }),
      rpc: async (name: string, input: { p_token: string }) => {
        if (name === "jr_release_cron_run_lock") releases.push(input.p_token);
        if (name === "jr_acquire_cron_run_lock") {
          return { data: true, error: null };
        }
        return { data: null, error: null };
      },
    } as unknown as Db;
    const saveBackup = vi.fn(async (_file: string, pauseIds: string[]) => {
      backups.push([...pauseIds]);
      if (backups.length === 3) throw new Error("second batch failed");
    });

    const error = await persistCurationPauses(db, ids, "backup.json", saveBackup).catch(
      (cause: unknown) => cause as Error,
    );
    if (!(error instanceof Error)) throw new Error("Expected the second batch to reject");
    expect(error.message).toContain("second batch failed");
    expect(error.message).toContain("rollback completed");
    expect(error.message).toContain("backup.json");
    expect(updates).toEqual([false, false, true, true]);
    expect(batchSizes).toEqual([50, 10, 50, 10]);
    expect(backups[0]).toHaveLength(60);
    expect(backups[1]).toHaveLength(50);
    expect(releases).toHaveLength(1);
  });

  it("aborts on catalog drift before writing", async () => {
    let writes = 0;
    let releases = 0;
    const db = {
      from: () => ({
        select: () => ({
          order: () => ({
            range: async () => ({
              data: [{ id: "company-a", name: "Company A", is_active: true }],
              error: null,
            }),
          }),
        }),
        update: () => {
          writes += 1;
          throw new Error("A paused-source update must not execute during catalog drift");
        },
      }),
      rpc: async (name: string) => {
        if (name === "jr_release_cron_run_lock") releases += 1;
        return { data: true, error: null };
      },
    } as unknown as Db;
    const saveBackup = vi.fn(async () => {});

    await expect(
      persistCurationPauses(db, ["company-a"], "backup.json", saveBackup, ["different-company"]),
    ).rejects.toThrow("Company catalog changed during curation");
    expect(writes).toBe(0);
    expect(saveBackup).not.toHaveBeenCalled();
    expect(releases).toBe(1);
  });

  it("reports a failed rollback together with the original failure and backup path", async () => {
    let backupWrites = 0;
    const db = {
      from: () => ({
        update: (payload: { is_active: boolean }) => ({
          in: (_field: string, batch: string[]) => ({
            eq: () => ({
              select: async () => {
                if (payload.is_active) return { data: null, error: { message: "restore failed" } };
                return { data: batch.map((id) => ({ id })), error: null };
              },
            }),
          }),
        }),
      }),
      rpc: async () => ({ data: true, error: null }),
    } as unknown as Db;
    const writeBackup = async () => {
      backupWrites += 1;
      if (backupWrites > 1) throw new Error("backup write failed");
    };

    const error = await persistCurationPauses(
      db,
      ["company-a"],
      "recovery.json",
      writeBackup,
    ).catch((cause: unknown) => cause as Error);
    if (!(error instanceof Error)) throw new Error("Expected the rollback to reject");
    expect(error.message).toContain("backup write failed");
    expect(error.message).toContain("restore failed");
    expect(error.message).toContain("recovery.json");
  });
});
