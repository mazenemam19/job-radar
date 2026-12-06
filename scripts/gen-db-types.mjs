// Regenerates src/lib/database.types.ts from the linked Supabase project.
// Reads SUPABASE_ACCESS_TOKEN (and SUPABASE_URL for the project ref) from
// the environment or .env.local. Run with: pnpm gen:types

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const env = {};
const envLocalPath = path.join(root, ".env.local");
if (existsSync(envLocalPath)) {
  for (const line of readFileSync(envLocalPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z_0-9]*)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
}

const token = process.env.SUPABASE_ACCESS_TOKEN ?? env.SUPABASE_ACCESS_TOKEN;
if (!token) {
  console.error(
    "SUPABASE_ACCESS_TOKEN is not set (.env.local or environment). " +
      "Create one at https://supabase.com/dashboard/account/tokens",
  );
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL ?? env.SUPABASE_URL ?? "";
const ref = /^https:\/\/([^.]+)\.supabase\./.exec(supabaseUrl)?.[1];
if (!ref) {
  console.error("Could not derive the project ref from SUPABASE_URL (environment or .env.local)");
  process.exit(1);
}

const redact = (s) => (s ?? "").split(token).join("[redacted]");

const result = spawnSync(
  "pnpm",
  [
    "dlx",
    "--reporter=silent",
    "--yes",
    "supabase@3.5.0",
    "gen",
    "types",
    "typescript",
    `--remote=${ref}`,
    "--schema",
    "public",
  ],
  {
    encoding: "utf8",
    env: { ...process.env, SUPABASE_ACCESS_TOKEN: token },
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
  },
);

const out = result.stdout ?? "";
if (result.status !== 0 || !/^\s*export type/m.test(out)) {
  console.error("supabase gen types failed:\n" + redact(result.stderr).split(/\r?\n/).slice(-8).join("\n"));
  process.exit(1);
}

const outPath = path.join(root, "src", "lib", "database.types.ts");
writeFileSync(outPath, out);
spawnSync("npx", ["prettier", "--write", outPath], { stdio: "inherit", shell: process.platform === "win32" });
console.log(`Wrote ${path.relative(root, outPath)} (${out.length} bytes) from project ${ref}`);
