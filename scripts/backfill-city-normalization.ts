// Usage: ts-node scripts/backfill-city-normalization.ts [--apply]
// Dry run by default; --apply writes repaired city/country identity fields.
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatLocationRepairSample,
  locationRepairKey,
  planLocationRepair,
} from "../src/lib/location-repair";
import type { LocationIdentityPayload, LocationIdentityRow } from "../src/lib/location-repair";
import type { Database } from "../src/lib/database.types";

const BATCH_SIZE = 500;
const UPDATE_CHUNK = 500;
const SAMPLE_LIMIT = 40;

type Db = SupabaseClient<Database>;
type RawJobRow = Database["public"]["Tables"]["raw_jobs"]["Row"];
type SelectedRow = Pick<
  RawJobRow,
  | "id"
  | "source_name"
  | "location"
  | "source_location"
  | "title"
  | "city"
  | "country"
  | "country_code"
  | "country_flag"
>;

interface PlannedRepair {
  payload: LocationIdentityPayload;
  ids: string[];
}

interface RepairPlan {
  scanned: number;
  affected: number;
  buckets: Map<string, PlannedRepair>;
  samples: string[];
  countryTransitions: Map<string, number>;
  cityTransitions: Map<string, number>;
}

async function fetchBatch(db: Db, cursor: string): Promise<SelectedRow[]> {
  const { data, error } = await db
    .from("raw_jobs")
    .select(
      "id, source_name, location, source_location, title, city, country, country_code, country_flag",
    )
    .gt("id", cursor)
    .order("id")
    .limit(BATCH_SIZE);
  if (error) throw new Error(`Select failed: ${error.message}`);
  return (data ?? []) as SelectedRow[];
}

function recordRepair(plan: RepairPlan, row: SelectedRow, payload: LocationIdentityPayload): void {
  plan.affected += 1;
  const transition = `${row.country_code ?? "∅"} -> ${payload.country_code ?? "∅"}`;
  plan.countryTransitions.set(transition, (plan.countryTransitions.get(transition) ?? 0) + 1);
  const cityTransition = `${row.city ?? "∅"} -> ${payload.city ?? "∅"}`;
  plan.cityTransitions.set(cityTransition, (plan.cityTransitions.get(cityTransition) ?? 0) + 1);
  if (plan.samples.length < SAMPLE_LIMIT) {
    plan.samples.push(formatLocationRepairSample(row, payload));
  }
  const key = locationRepairKey(payload);
  const bucket = plan.buckets.get(key) ?? { payload, ids: [] };
  bucket.ids.push(row.id);
  plan.buckets.set(key, bucket);
}

async function buildPlan(db: Db): Promise<RepairPlan> {
  const plan: RepairPlan = {
    scanned: 0,
    affected: 0,
    buckets: new Map(),
    samples: [],
    countryTransitions: new Map(),
    cityTransitions: new Map(),
  };

  let cursor = "";
  for (;;) {
    const rows = await fetchBatch(db, cursor);
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    plan.scanned += rows.length;

    for (const row of rows) {
      const input: LocationIdentityRow = {
        id: row.id,
        source_name: row.source_name,
        location: row.location,
        source_location: row.source_location,
        title: row.title,
        city: row.city,
        country: row.country,
        country_code: row.country_code,
        country_flag: row.country_flag,
      };
      const payload = planLocationRepair(input);
      if (payload) recordRepair(plan, row, payload);
    }
  }

  return plan;
}

async function applyPlan(db: Db, buckets: Map<string, PlannedRepair>): Promise<number> {
  let updated = 0;
  for (const { payload, ids } of buckets.values()) {
    for (let i = 0; i < ids.length; i += UPDATE_CHUNK) {
      const chunk = ids.slice(i, i + UPDATE_CHUNK);
      const { error } = await db.from("raw_jobs").update(payload).in("id", chunk);
      if (error) throw new Error(`Update failed: ${error.message}`);
      updated += chunk.length;
    }
  }
  return updated;
}

function printPlan(plan: RepairPlan, dryRun: boolean): void {
  console.log(dryRun ? "(dry run - no writes; pass --apply to update)" : "(apply mode)");
  console.log(`scanned ${plan.scanned}`);
  console.log(`affected ${plan.affected}`);
  console.log(`unchanged ${plan.scanned - plan.affected}`);

  for (const [transition, count] of [...plan.countryTransitions.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    console.log(`country transition ${transition}: ${count}`);
  }
  for (const [transition, count] of [...plan.cityTransitions.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    console.log(`city transition ${transition}: ${count}`);
  }

  if (plan.samples.length > 0) {
    console.log("affected rows (before -> after):");
    for (const sample of plan.samples) console.log(`  ${sample}`);
  }
  if (plan.affected > plan.samples.length) {
    console.log(`  ... ${plan.affected - plan.samples.length} more affected rows`);
  }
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
  const plan = await buildPlan(db);
  printPlan(plan, dryRun);

  if (!apply || plan.affected === 0) return;
  const updated = await applyPlan(db, plan.buckets);
  console.log(`updated ${updated} raw_jobs rows`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
