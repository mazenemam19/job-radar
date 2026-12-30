// Frozen read-only baseline report CLI (#184, C3).
// Usage:
//   ts-node -r tsconfig-paths/register --project tsconfig.scripts.json \
//     src/scripts/source-baseline-report.ts \
//     --window-start 2026-12-01T00:00:00.000Z --window-end 2026-12-15T00:00:00.000Z \
//     [--output baseline.json] [--dry-run]
// Dry run validates args and prints the frozen window/query plan without
// querying the database or writing any file. The script only selects from
// source_fetch_attempts, raw_jobs and ats_companies and never writes the DB.

import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../lib/database.types";
import { generateSourceBaselineReport } from "../lib/source-baseline-report-loader";
import { runSourceBaselineReportCli } from "../lib/source-baseline-report-cli";

function createReadOnlyDb() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  }
  return createClient<Database>(url, key, { auth: { persistSession: false } });
}

async function main(): Promise<void> {
  const result = await runSourceBaselineReportCli(process.argv.slice(2), {
    generateReport: (options) => generateSourceBaselineReport(createReadOnlyDb(), options),
    writeFile: (path, content) => writeFileSync(path, content, "utf8"),
    writeStdout: (text) => console.log(text),
    now: () => new Date().toISOString(),
  });
  if (result.wroteOutputPath) {
    console.error(`Wrote frozen baseline report to ${result.wroteOutputPath}`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
