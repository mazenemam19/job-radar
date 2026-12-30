// Usage: ts-node scripts/backfill-employment-evidence.ts [--apply]
// Dry run by default; --apply writes reconciled employment_types.
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyStoredEmploymentEvidence } from "../src/lib/employment-evidence";
import { JOB_EMPLOYMENT_TYPES } from "../src/lib/search-profile";
import type { Database } from "../src/lib/database.types";
import type { JobEmploymentType } from "../src/lib/types";

const BATCH_SIZE = 500;
const UPDATE_CHUNK = 500;
const SAMPLE_LIMIT = 20;

type Db = SupabaseClient<Database>;
type RawJobRow = Database["public"]["Tables"]["raw_jobs"]["Row"];
type SelectedRow = Pick<RawJobRow, "id" | "title" | "description" | "employment_types">;

interface ChangedBucket {
  ids: string[];
  nextEmploymentTypes: JobEmploymentType[];
}

interface RowChange {
  id: string;
  nextEmploymentTypes: JobEmploymentType[];
  removedWorkingStudent: boolean;
  addedWorkingStudent: boolean;
  sample: string;
}

interface RunStats {
  scanned: number;
  changed: number;
  removedWorkingStudent: number;
  addedWorkingStudent: number;
  skippedUnknown: number;
  categoryCounts: Map<string, number>;
  buckets: Map<string, ChangedBucket>;
  samples: string[];
}

function isJobEmploymentType(value: string): value is JobEmploymentType {
  return (JOB_EMPLOYMENT_TYPES as readonly string[]).includes(value);
}

function toEmploymentTypes(values: readonly string[]): JobEmploymentType[] {
  return values.filter(isJobEmploymentType);
}

async function fetchBatch(db: Db, cursor: string): Promise<SelectedRow[]> {
  const { data, error } = await db
    .from("raw_jobs")
    .select("id, title, description, employment_types")
    .gt("id", cursor)
    .order("id")
    .limit(BATCH_SIZE);
  if (error) throw new Error(`Select failed: ${error.message}`);
  return (data ?? []) as SelectedRow[];
}

function evaluateRow(row: SelectedRow, stats: RunStats): RowChange | null {
  const rawEmploymentTypes = row.employment_types ?? [];
  if (rawEmploymentTypes.some((value) => !isJobEmploymentType(value))) {
    stats.skippedUnknown += 1;
    return null;
  }
  const employmentTypes = toEmploymentTypes(rawEmploymentTypes);
  const result = classifyStoredEmploymentEvidence({
    title: row.title ?? undefined,
    description: row.description ?? undefined,
    employmentTypes,
  });
  stats.categoryCounts.set(
    result.evidence.category,
    (stats.categoryCounts.get(result.evidence.category) ?? 0) + 1,
  );
  if (!result.reconciliation.changed) return null;
  return {
    id: row.id,
    nextEmploymentTypes: result.reconciliation.nextEmploymentTypes,
    removedWorkingStudent: result.reconciliation.removedWorkingStudent,
    addedWorkingStudent: result.reconciliation.addedWorkingStudent,
    sample: `${row.id} [${result.evidence.category}]: ${employmentTypes.join("+") || "none"} -> ${
      result.reconciliation.nextEmploymentTypes.join("+") || "none"
    }`,
  };
}

function recordChange(stats: RunStats, change: RowChange, dryRun: boolean): void {
  stats.changed++;
  if (change.removedWorkingStudent) stats.removedWorkingStudent++;
  if (change.addedWorkingStudent) stats.addedWorkingStudent++;
  if (stats.samples.length < SAMPLE_LIMIT) stats.samples.push(change.sample);
  if (dryRun) return;
  const key = JSON.stringify(change.nextEmploymentTypes);
  const bucket = stats.buckets.get(key) ?? {
    ids: [],
    nextEmploymentTypes: change.nextEmploymentTypes,
  };
  bucket.ids.push(change.id);
  stats.buckets.set(key, bucket);
}

async function applyBuckets(db: Db, buckets: Map<string, ChangedBucket>): Promise<void> {
  for (const { ids, nextEmploymentTypes } of buckets.values()) {
    for (let i = 0; i < ids.length; i += UPDATE_CHUNK) {
      const chunk = ids.slice(i, i + UPDATE_CHUNK);
      const { error } = await db
        .from("raw_jobs")
        .update({ employment_types: nextEmploymentTypes })
        .in("id", chunk);
      if (error) throw new Error(`Update failed: ${error.message}`);
    }
  }
}

async function applyBatch(
  db: Db,
  rows: SelectedRow[],
  dryRun: boolean,
  stats: RunStats,
): Promise<void> {
  for (const row of rows) {
    const change = evaluateRow(row, stats);
    if (change) recordChange(stats, change, dryRun);
  }
  if (dryRun || stats.buckets.size === 0) return;
  await applyBuckets(db, stats.buckets);
  stats.buckets.clear();
}

async function main() {
  const apply = process.argv.includes("--apply");
  const dryRun = !apply;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
    process.exit(1);
  }
  const db = createClient<Database>(url, key, { auth: { persistSession: false } });
  const stats: RunStats = {
    scanned: 0,
    changed: 0,
    removedWorkingStudent: 0,
    addedWorkingStudent: 0,
    skippedUnknown: 0,
    categoryCounts: new Map(),
    buckets: new Map(),
    samples: [],
  };

  console.log(dryRun ? "(dry run - no writes; pass --apply to update)" : "(apply mode)");
  let cursor = "";
  for (;;) {
    const rows = await fetchBatch(db, cursor);
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    stats.scanned += rows.length;
    await applyBatch(db, rows, dryRun, stats);
  }

  console.log(`scanned ${stats.scanned}`);
  console.log(`changed ${stats.changed}`);
  console.log(`removed working_student ${stats.removedWorkingStudent}`);
  console.log(`added working_student ${stats.addedWorkingStudent}`);
  console.log(`skipped unknown employment types ${stats.skippedUnknown}`);
  for (const [category, count] of [...stats.categoryCounts.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    console.log(`category ${category} ${count}`);
  }
  if (stats.samples.length > 0) {
    console.log("sample changes:");
    for (const sample of stats.samples) console.log(`  ${sample}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
