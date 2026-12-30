import { afterEach, describe, it, expect, vi } from "vitest";
import { upsertRawJobs } from "../cron/upsert-raw-jobs";
import type { RawJob } from "../types";

function makeRawJob(id: string): RawJob {
  return {
    id,
    title: "Senior Engineer",
    company: "Test Corp",
    location: "London",
    country: "GB",
    country_flag: "🇬🇧",
    url: `https://example.com/${id}`,
    description: "React TypeScript",
    posted_at: new Date().toISOString(),
    fetched_at: new Date().toISOString(),
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Test Corp",
    ats_type: "greenhouse",
    created_at: new Date().toISOString(),
  };
}

function makeDb(
  overrides: { existingIds?: string[]; rpcError?: string; upsertError?: string } = {},
) {
  const rpc = vi
    .fn()
    .mockImplementation(async (_name: string, args: { p_rows?: { id: string }[] }) => {
      if (overrides.rpcError) return { data: null, error: { message: overrides.rpcError } };
      const rows = args.p_rows ?? [];
      return {
        data: rows.map((row) => ({ job_id: row.id, outcome: "inserted" })),
        error: null,
      };
    });
  const upsert = vi.fn().mockResolvedValue({
    error: overrides.upsertError ? { message: overrides.upsertError } : null,
  });
  const select = vi.fn().mockReturnValue({
    in: vi.fn().mockResolvedValue({
      data: (overrides.existingIds ?? []).map((id) => ({ id })),
      error: null,
    }),
  });
  return { from: vi.fn().mockReturnValue({ select, upsert }), rpc, upsert, select };
}

afterEach(() => {
  delete process.env.RAW_JOB_LINEAGE_ENABLED;
});

describe("upsertRawJobs", () => {
  it("returns no errors and makes no DB call for an empty job list", async () => {
    const db = makeDb();
    const errors = await upsertRawJobs(db as never, []);

    expect(errors).toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("deduplicates jobs with the same id within a chunk", async () => {
    const db = makeDb();
    const jobs = [makeRawJob("dup"), makeRawJob("dup"), makeRawJob("unique")];

    await upsertRawJobs(db as never, jobs);

    const upserted = db.rpc.mock.calls[0][1].p_rows as { id: string }[];
    expect(upserted).toHaveLength(2);
    expect(upserted.map((r) => r.id).sort()).toEqual(["dup", "unique"]);
  });

  it("persists normalized posting attributes and evidence", async () => {
    const db = makeDb();
    const job = makeRawJob("normalized");
    job.source_location = "Erlangen, Germany";
    job.country_code = "DE";
    job.city = "Erlangen";
    job.workplace_type = "hybrid";
    job.employment_types = ["working_student"];
    job.work_authorization_status = "sponsorship_unavailable";
    job.work_authorization_evidence = "No visa sponsorship is available.";
    job.language_requirements = ["English"];
    job.language_evidence = "English is our working language.";
    job.source_country_code = "DE";

    await upsertRawJobs(db as never, [job]);

    expect(db.rpc.mock.calls[0][1].p_rows).toMatchObject([
      {
        source_location: "Erlangen, Germany",
        country_code: "DE",
        city: "Erlangen",
        workplace_type: "hybrid",
        employment_types: ["working_student"],
        work_authorization_status: "sponsorship_unavailable",
        work_authorization_evidence: "No visa sponsorship is available.",
        language_requirements: ["English"],
        language_evidence: "English is our working language.",
        source_country_code: "DE",
      },
    ]);
  });

  it("updates a legacy row instead of creating a canonical duplicate during the transition", async () => {
    const job = makeRawJob("greenhouse_canonical");
    job.source_id = "global_gh_testcorp_123";
    const db = makeDb({ existingIds: ["local_gh_testcorp_123"] });

    await upsertRawJobs(db as never, [job]);

    expect(db.rpc.mock.calls[0][1].p_rows).toMatchObject([{ id: "local_gh_testcorp_123" }]);
    expect(db.rpc.mock.calls[0][1].p_rows[0]).not.toHaveProperty("source_id");
  });

  it("splits more than 500 jobs into multiple chunks", async () => {
    const db = makeDb();
    const jobs = Array.from({ length: 750 }, (_, i) => makeRawJob(`job-${i}`));

    await upsertRawJobs(db as never, jobs);

    expect(db.rpc).toHaveBeenCalledTimes(2);
    expect((db.rpc.mock.calls[0][1].p_rows as unknown[]).length).toBe(500);
    expect((db.rpc.mock.calls[1][1].p_rows as unknown[]).length).toBe(250);
  });

  it("splits lookup requests by encoded id length for long legacy provider ids", async () => {
    const db = makeDb();
    const longSuffix = "x".repeat(180);
    const jobs = Array.from({ length: 30 }, (_, i) => {
      const job = makeRawJob(`canon_${i}`);
      job.source_id = `global_${longSuffix}_${i}`;
      return job;
    });

    await upsertRawJobs(db as never, jobs);

    const inMock = db.select.mock.results[0].value.in as ReturnType<typeof vi.fn>;
    expect(inMock.mock.calls.length).toBeGreaterThan(1);
    const queriedIds = inMock.mock.calls.flatMap((call) => call[1] as string[]);
    expect(new Set(queriedIds).size).toBeGreaterThanOrEqual(150);
    for (const [, ids] of inMock.mock.calls as [string, string[]][]) {
      const encoded = ids.reduce((sum, id) => sum + encodeURIComponent(id).length + 4, 0);
      expect(encoded).toBeLessThanOrEqual(5600);
    }
  });

  it("collects one error message per failed chunk without throwing", async () => {
    const db = makeDb({ rpcError: "boom" });
    const errors = await upsertRawJobs(db as never, [makeRawJob("a")]);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/boom/);
  });

  it("bypasses the lineage RPC when RAW_JOB_LINEAGE_ENABLED is disabled", async () => {
    process.env.RAW_JOB_LINEAGE_ENABLED = "false";
    const db = makeDb();
    const job = makeRawJob("legacy-path");
    job.created_at = "2025-01-01T00:00:00.000Z";

    await upsertRawJobs(db as never, [job]);

    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.upsert).toHaveBeenCalledTimes(1);
    const rows = db.upsert.mock.calls[0][0] as { id: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("legacy-path");
    expect(rows[0]).not.toHaveProperty("content_hash");
    expect(rows[0]).not.toHaveProperty("created_at");
    expect(db.upsert.mock.calls[0][1]).toEqual({
      onConflict: "id",
      ignoreDuplicates: false,
    });
  });
});
