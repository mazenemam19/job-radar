// Read-only shadow scheduler evidence report CLI.
// Usage:
//   ts-node -r tsconfig-paths/register --project tsconfig.scripts.json \
//     src/scripts/source-schedule-shadow-report.ts \
//     --window-start 2026-12-01T00:00:00.000Z --window-end 2026-12-08T00:00:00.000Z \
//     [--output shadow-report.json] [--dry-run]
// Dry run validates args and prints the frozen window and evidence criteria
// without querying the database or writing any file. The script only selects
// from source_schedule_shadow_observations and ats_companies and never writes
// the database or activates production scheduling.

import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../lib/database.types";
import { generateSourceScheduleShadowReport } from "../lib/source-schedule-shadow-report-loader";
import { runSourceScheduleShadowReportCli } from "../lib/source-schedule-shadow-report-cli";

function createReadOnlyDb() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  }
  return createClient<Database>(url, key, { auth: { persistSession: false } });
}

async function main(): Promise<void> {
  const result = await runSourceScheduleShadowReportCli(process.argv.slice(2), {
    generateReport: (options) => generateSourceScheduleShadowReport(createReadOnlyDb(), options),
    writeFile: (path, content) => writeFileSync(path, content, "utf8"),
    writeStdout: (text) => console.log(text),
  });
  if (result.wroteOutputPath) {
    console.error(`Wrote shadow scheduler evidence report to ${result.wroteOutputPath}`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
