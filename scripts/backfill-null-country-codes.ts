#!/usr/bin/env ts-node
// scripts/backfill-null-country-codes.ts
//
// One-shot backfill for the expanded location coverage (issue #130):
// re-normalizes raw_jobs rows whose country_code is NULL with the current
// normalizePostingLocation, so the full ISO country/city set applies to
// existing rows without waiting for the next scrape. Only rows the
// normalizer can resolve are updated; still-unresolved rows stay NULL and
// visible for review. Idempotent — the pass walks NULL rows by id cursor,
// so re-running resolves nothing new.
//
// Run with:
//   pnpm run backfill-country-codes            (apply)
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
import { normalizePostingLocation } from "../src/lib/job-normalization";
import type { Database } from "../src/lib/database.types";

const BATCH_SIZE = 500;
const UPDATE_CHUNK = 500;

type BackfillPayload = {
  country_code: string;
  country: string;
  country_flag: string;
  city: string | null;
};

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
    process.exit(1);
  }
  const db = createClient<Database>(url, key, { auth: { persistSession: false } });

  const { count: before, error: beforeError } = await db
    .from("raw_jobs")
    .select("id", { count: "exact", head: true })
    .is("country_code", null);
  if (beforeError) {
    console.error(`Count failed: ${beforeError.message}`);
    process.exit(1);
  }
  console.log(`NULL country_code rows before: ${before}`);
  if (dryRun) console.log("(dry run — no writes)");

  const resolvedByCode = new Map<string, number>();
  let scanned = 0;
  let resolved = 0;
  let cursor = "";

  for (;;) {
    const { data: rows, error } = await db
      .from("raw_jobs")
      .select("id, location, title")
      .is("country_code", null)
      .gt("id", cursor)
      .order("id")
      .limit(BATCH_SIZE);
    if (error) {
      console.error(`Select failed: ${error.message}`);
      process.exit(1);
    }
    if (!rows || rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    scanned += rows.length;

    const byPayload = new Map<string, { payload: BackfillPayload; ids: string[] }>();
    for (const row of rows) {
      const normalized = normalizePostingLocation(row.location ?? "", row.title ?? "");
      if (!normalized.countryCode) continue;
      resolved += 1;
      resolvedByCode.set(
        normalized.countryCode,
        (resolvedByCode.get(normalized.countryCode) ?? 0) + 1,
      );
      const payload: BackfillPayload = {
        country_code: normalized.countryCode,
        country: normalized.country,
        country_flag: normalized.countryFlag,
        city: normalized.city,
      };
      const keyText = JSON.stringify(payload);
      const target: { payload: BackfillPayload; ids: string[] } = byPayload.get(keyText) ?? {
        payload,
        ids: [],
      };
      target.ids.push(row.id);
      byPayload.set(keyText, target);
    }

    if (dryRun || byPayload.size === 0) continue;

    for (const { payload, ids } of byPayload.values()) {
      for (let i = 0; i < ids.length; i += UPDATE_CHUNK) {
        const { error: updateError } = await db
          .from("raw_jobs")
          .update(payload)
          .in("id", ids.slice(i, i + UPDATE_CHUNK));
        if (updateError) {
          console.error(`Update failed: ${updateError.message}`);
          process.exit(1);
        }
      }
    }
    console.log(`  ...scanned ${scanned}, resolved ${resolved}`);
  }

  const { count: after, error: afterError } = await db
    .from("raw_jobs")
    .select("id", { count: "exact", head: true })
    .is("country_code", null);
  if (afterError) {
    console.error(`Count failed: ${afterError.message}`);
    process.exit(1);
  }

  console.log(`\nscanned: ${scanned} | resolved: ${resolved} | NULL after: ${after}`);
  const top = [...resolvedByCode.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
  console.log("top resolved codes:", top.map(([code, n]) => `${code}:${n}`).join(" "));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
