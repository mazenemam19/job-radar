// Generates or verifies src/lib/database.types.ts against the linked
// Supabase project. Reads SUPABASE_ACCESS_TOKEN (and SUPABASE_URL for the
// project ref) from the environment or .env.local.
//
//   pnpm gen:types            fetch the live schema and rewrite the file
//   pnpm check:db-types       fetch the live schema, write nothing; exit 1
//                             if the file on disk no longer matches
//
// check mode is what .husky/pre-push runs, so a push carrying stale DB
// types is blocked instead of silently going out with regenerated edits
// left in the working tree.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CHECK = process.argv.includes("--check");
const TOKEN_HELP =
  "Create a new one at https://supabase.com/dashboard/account/tokens " +
  "and update SUPABASE_ACCESS_TOKEN in .env.local. Personal access tokens " +
  "expire — if this worked before, the token probably just did.";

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
  console.error(`SUPABASE_ACCESS_TOKEN is not set (.env.local or environment). ${TOKEN_HELP}`);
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
  console.error(
    "supabase gen types failed:\n" + redact(result.stderr).split(/\r?\n/).slice(-8).join("\n"),
  );
  console.error(TOKEN_HELP);
  process.exit(1);
}

const formatted = spawnSync("pnpm", ["exec", "prettier", "--parser", "typescript"], {
  encoding: "utf8",
  input: out,
  shell: process.platform === "win32",
});
if (formatted.status !== 0) {
  console.error("prettier failed to format the generated types");
  process.exit(1);
}
const generated = (formatted.stdout ?? "").replace(/\r\n/g, "\n");

const outPath = path.join(root, "src", "lib", "database.types.ts");

if (CHECK) {
  const onDisk = readFileSync(outPath, "utf8").replace(/\r\n/g, "\n");
  if (onDisk === generated) {
    console.log(`database.types.ts matches the live schema (project ${ref})`);
    process.exit(0);
  }
  console.error(
    "\nsrc/lib/database.types.ts no longer matches the live database — " +
      "someone changed the schema (dashboard SQL editor or a migration) " +
      "without regenerating the types.\n" +
      "Fix: run `pnpm gen:types`, review the diff, commit it, then push again.\n" +
      "Offline or the token expired? Push anyway with `git push --no-verify`.",
  );
  process.exit(1);
}

writeFileSync(outPath, generated);
console.log(
  `Wrote ${path.relative(root, outPath)} (${generated.length} bytes) from project ${ref}`,
);
