import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applyCuration, validateFocusBackup } from "../../../scripts/curate-student-sources";
import type { CompanyCurationRow } from "../student-source-curation";
import type { Database } from "../database.types";

type Db = SupabaseClient<Database>;

function makeDatabase(
  companies: CompanyCurationRow[],
  studentSourceNames: string[],
): { db: Db; batchSizes: number[] } {
  const batchSizes: number[] = [];
  const db = {
    from: (table: string) => {
      if (table === "ats_companies") {
        return {
          select: () => ({
            order: () => ({
              range: async () => ({ data: companies, error: null }),
            }),
          }),
          update: () => ({
            in: (_field: string, ids: string[]) => ({
              eq: () => ({
                select: async () => {
                  batchSizes.push(ids.length);
                  return { data: ids.map((id) => ({ id })), error: null };
                },
              }),
            }),
          }),
        };
      }
      const query = {
        contains: () => query,
        order: () => query,
        range: async () => ({
          data: studentSourceNames.map((sourceName, index) => ({
            id: `evidence-${index}`,
            source_name: sourceName,
          })),
          error: null,
        }),
      };
      return { select: () => query };
    },
    rpc: async () => ({ data: true, error: null }),
  } as unknown as Db;
  return { db, batchSizes };
}

describe("student-source curation apply path", () => {
  it("writes a valid recovery backup with the production writer", async () => {
    const focusedId = randomUUID();
    const unrelatedId = randomUUID();
    const { db } = makeDatabase(
      [
        { id: focusedId, name: "Focused Employer", is_active: true },
        { id: unrelatedId, name: "Unrelated Employer", is_active: true },
      ],
      ["Focused Employer"],
    );

    let backupFile: string | null = null;
    try {
      backupFile = await applyCuration(db, true);
      expect(backupFile).not.toBeNull();
      const contents: unknown = JSON.parse(await readFile(backupFile as string, "utf8"));
      expect(validateFocusBackup(contents)).toEqual([unrelatedId]);
    } finally {
      if (backupFile) await unlink(backupFile);
    }
  });
});
