#!/usr/bin/env ts-node
// scripts/backfill-null-country-codes.ts
//
// One-shot backfill for the expanded location coverage (issue #130). Two
// passes, both idempotent, both cursor-paginated by id:
//
//   1. "null" pass — re-normalizes raw_jobs rows whose country_code is NULL
//      with the current normalizePostingLocation, so the full ISO
//      country/city set applies to existing rows without waiting for the
//      next scrape. Only rows that resolve to a country are written;
//      still-unresolved rows stay NULL and visible for review.
//   2. "collision" pass — re-normalizes rows whose country_code is a US
//      state-abbreviation collision code (AMBIGUOUS_BARE_COUNTRY_CODES).
//      The bare-token branch can no longer produce those stamps, and rows
//      carrying them keep mis-filtering the RPC's location stage
//      ("San Francisco, CA" counted as Canada) until re-normalized. The
//      pass writes the fresh result, including clearing to NULL when the
//      location no longer resolves.
//
// Run with:
//   pnpm run backfill-country-codes               (apply)
//   pnpm run backfill-country-codes -- --dry-run  (report only)
//
// Requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in .env.local.
//
// Exit codes:
//   0 — backfill completed (or dry run reported)
//   1 — missing env vars or a database error

import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePostingLocation } from "../src/lib/job-normalization";
import { AMBIGUOUS_BARE_COUNTRY_CODES } from "../src/lib/country-data";
import type { Database } from "../src/lib/database.types";

const BATCH_SIZE = 500;
const UPDATE_CHUNK = 500;

type Db = SupabaseClient<Database>;
type RawJobRow = Database["public"]["Tables"]["raw_jobs"]["Row"];
type SelectedRow = Pick<
  RawJobRow,
  "id" | "location" | "title" | "country_code" | "country" | "country_flag" | "city"
>;

type BackfillPayload = {
  country_code: string | null;
  country: string;
  country_flag: string;
  city: string | null;
};

type PassStats = {
  scanned: number;
  updated: number;
  byCode: Map<string, number>;
};

type Scope = "null" | "collision";

function payloadFor(row: SelectedRow): BackfillPayload {
  const normalized = normalizePostingLocation(row.location, row.title);
  return {
    country_code: normalized.countryCode,
    country: normalized.country,
    country_flag: normalized.countryFlag,
    city: normalized.city,
  };
}

function sameAsStored(row: SelectedRow, payload: BackfillPayload): boolean {
  return (
    row.country_code === payload.country_code &&
    row.country === payload.country &&
    row.country_flag === payload.country_flag &&
    (row.city ?? null) === (payload.city ?? null)
  );
}

async function fetchBatch(db: Db, scope: Scope, cursor: string): Promise<SelectedRow[]> {
  const base = db
    .from("raw_jobs")
    .select("id, location, title, country_code, country, country_flag, city")
    .gt("id", cursor)
    .order("id")
    .limit(BATCH_SIZE);
  const { data, error } =
    scope === "null"
      ? await base.is("country_code", null)
      : await base.in("country_code", [...AMBIGUOUS_BARE_COUNTRY_CODES]);
  if (error) throw new Error(`Select failed: ${error.message}`);
  return (data ?? []) as SelectedRow[];
}

async function applyPayloads(
  db: Db,
  byPayload: Map<string, { payload: BackfillPayload; ids: string[] }>,
): Promise<number> {
  let updated = 0;
  for (const { payload, ids } of byPayload.values()) {
    for (let i = 0; i < ids.length; i += UPDATE_CHUNK) {
      const chunk = ids.slice(i, i + UPDATE_CHUNK);
      const { error } = await db.from("raw_jobs").update(payload).in("id", chunk);
      if (error) throw new Error(`Update failed: ${error.message}`);
      updated += chunk.length;
    }
  }
  return updated;
}

function groupPayloads(
  rows: SelectedRow[],
  scope: Scope,
  stats: PassStats,
): Map<string, { payload: BackfillPayload; ids: string[] }> {
  const byPayload = new Map<string, { payload: BackfillPayload; ids: string[] }>();
  for (const row of rows) {
    const payload = payloadFor(row);
    if (scope === "null" && payload.country_code === null) continue;
    if (scope === "collision" && sameAsStored(row, payload)) continue;
    if (payload.country_code !== null) {
      stats.byCode.set(payload.country_code, (stats.byCode.get(payload.country_code) ?? 0) + 1);
    }
    const key = JSON.stringify(payload);
    const entry = byPayload.get(key) ?? { payload, ids: [] };
    entry.ids.push(row.id);
    byPayload.set(key, entry);
  }
  return byPayload;
}

async function runPass(db: Db, scope: Scope, dryRun: boolean): Promise<PassStats> {
  const stats: PassStats = { scanned: 0, updated: 0, byCode: new Map() };
  let cursor = "";
  for (;;) {
    const rows = await fetchBatch(db, scope, cursor);
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    stats.scanned += rows.length;

    const byPayload = groupPayloads(rows, scope, stats);
    if (dryRun) continue;
    stats.updated += await applyPayloads(db, byPayload);
    console.log(`  [${scope}] scanned ${stats.scanned}, updated ${stats.updated}`);
  }
  return stats;
}

async function countNulls(db: Db): Promise<number> {
  const { count, error } = await db
    .from("raw_jobs")
    .select("id", { count: "exact", head: true })
    .is("country_code", null);
  if (error) throw new Error(`Count failed: ${error.message}`);
  return count ?? 0;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
    process.exit(1);
  }
  const db = createClient<Database>(url, key, { auth: { persistSession: false } });

  const before = await countNulls(db);
  console.log(`NULL country_code rows before: ${before}`);
  if (dryRun) console.log("(dry run — no writes)");

  const nullPass = await runPass(db, "null", dryRun);
  const collisionPass = await runPass(db, "collision", dryRun);
  const after = await countNulls(db);

  console.log(`\nnull pass:      scanned ${nullPass.scanned}, updated ${nullPass.updated}`);
  console.log(`collision pass: scanned ${collisionPass.scanned}, updated ${collisionPass.updated}`);
  console.log(`NULL country_code rows after: ${after}`);

  const combined = new Map<string, number>();
  for (const pass of [nullPass, collisionPass]) {
    for (const [code, n] of pass.byCode) {
      combined.set(code, (combined.get(code) ?? 0) + n);
    }
  }
  const top = [...combined.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
  console.log("top resolved codes:", top.map(([code, n]) => `${code}:${n}`).join(" "));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
