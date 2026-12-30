// Usage: ts-node scripts/curate-student-sources.ts [--apply | --restore <backup-file>]
import { config } from "dotenv";
config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  planStudentSourceCuration,
  type CompanyCurationRow,
} from "../src/lib/student-source-curation";
import type { Database } from "../src/lib/database.types";
import { acquireCronRunLock, releaseCronRunLock } from "../src/lib/cron/run-lock";

const PAGE_SIZE = 1000;
const UPDATE_CHUNK = 50;
const NATIVE_STUDENT_SOURCES = ["Arbeitnow", "FAU Jobs"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Db = SupabaseClient<Database>;
type BackupWriter = (file: string, pauseIds: string[]) => Promise<void>;
type CurationArgs = { mode: "dry-run" } | { mode: "apply" } | { mode: "restore"; file: string };

function createDb(): Db {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service credentials are required");
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function parseCurationArgs(args: string[]): CurationArgs {
  if (args.length === 0) return { mode: "dry-run" };
  if (args.length === 1 && args[0] === "--apply") return { mode: "apply" };
  if (args.length === 2 && args[0] === "--restore" && args[1].trim())
    return { mode: "restore", file: args[1] };
  throw new Error("Usage: curate-student-sources.ts [--apply | --restore <backup-file>]");
}

export function validateFocusBackup(value: unknown): string[] {
  if (typeof value !== "object" || value === null) throw new Error("Invalid student-focus backup");
  const candidate = value as { pauseIds?: unknown };
  if (!Array.isArray(candidate.pauseIds)) throw new Error("Invalid student-focus backup");
  const ids = [...new Set(candidate.pauseIds)];
  if (!ids.every((id) => typeof id === "string" && UUID_PATTERN.test(id))) {
    throw new Error("Invalid student-focus backup");
  }
  return ids;
}

async function loadCompanies(db: Db): Promise<CompanyCurationRow[]> {
  const rows: CompanyCurationRow[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await db
      .from("ats_companies")
      .select("id,name,is_active")
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Company catalog read failed: ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
    offset += data.length;
  }
}

export async function loadStudentSourceNames(db: Db): Promise<string[]> {
  const names: string[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await db
      .from("raw_jobs")
      .select("id,source_name")
      .contains("employment_types", ["working_student"])
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Student-source read failed: ${error.message}`);
    for (const row of data) if (typeof row.source_name === "string") names.push(row.source_name);
    if (data.length < PAGE_SIZE) return names;
    offset += data.length;
  }
}

function chunks(ids: string[]): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += UPDATE_CHUNK) {
    batches.push(ids.slice(index, index + UPDATE_CHUNK));
  }
  return batches;
}

async function setActiveState(db: Db, ids: string[], isActive: boolean): Promise<string[]> {
  const updated: string[] = [];
  for (const batch of chunks(ids)) {
    const { data, error } = await db
      .from("ats_companies")
      .update({ is_active: isActive })
      .in("id", batch)
      .eq("is_active", !isActive)
      .select("id");
    if (error) throw new Error(`Company activation update failed: ${error.message}`);
    updated.push(...data.map((row) => row.id));
  }
  return updated;
}

async function writeBackupSnapshot(file: string, pauseIds: string[]): Promise<void> {
  await writeFile(file, JSON.stringify({ pauseIds }, null, 2), "utf8");
}

async function backupFilePath(pauseIds: string[]): Promise<string> {
  const directory = path.join(os.tmpdir(), "opencode", "student-focus-backups");
  await mkdir(directory, { recursive: true });
  const file = path.join(
    directory,
    `before-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
  await writeFile(file, JSON.stringify({ pauseIds }, null, 2), "utf8");
  return file;
}

async function withCatalogLock<T>(db: Db, operation: () => Promise<T>): Promise<T> {
  const lock = await acquireCronRunLock(db);
  if (!lock) throw new Error("Catalog is already being changed by another cron run");
  try {
    return await operation();
  } finally {
    await releaseCronRunLock(db, lock);
  }
}

export async function persistCurationPauses(
  db: Db,
  pauseIds: string[],
  backupFile: string,
  saveBackup: BackupWriter = writeBackupSnapshot,
  expectedActiveIds?: string[],
): Promise<void> {
  if (pauseIds.length === 0) return;
  await withCatalogLock(db, async () => {
    if (expectedActiveIds) {
      const actualActiveIds = (await loadCompanies(db))
        .filter((row) => row.is_active)
        .map((row) => row.id)
        .sort();
      const expected = [...expectedActiveIds].sort();
      if (JSON.stringify(actualActiveIds) !== JSON.stringify(expected)) {
        throw new Error("Company catalog changed during curation; rerun the dry-run");
      }
    }

    await saveBackup(backupFile, pauseIds);
    const confirmedPaused: string[] = [];
    try {
      for (const batch of chunks(pauseIds)) {
        confirmedPaused.push(...(await setActiveState(db, batch, false)));
        await saveBackup(backupFile, confirmedPaused);
      }
    } catch (cause) {
      const originalMessage = errorMessage(cause);
      try {
        await setActiveState(db, confirmedPaused, true);
      } catch (rollbackCause) {
        throw new Error(
          `${originalMessage}; rollback also failed: ${errorMessage(rollbackCause)}; backup: ${backupFile}`,
        );
      }
      throw new Error(`${originalMessage}; rollback completed; backup: ${backupFile}`);
    }
  });
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export async function applyCuration(db: Db, apply: boolean): Promise<string | null> {
  const [companies, studentSourceNames] = await Promise.all([
    loadCompanies(db),
    loadStudentSourceNames(db),
  ]);
  const plan = planStudentSourceCuration({
    companies,
    studentSourceNames,
    nativeStudentSourceNames: NATIVE_STUDENT_SOURCES,
  });
  console.log(
    JSON.stringify(
      {
        mode: apply ? "apply" : "dry-run",
        previousActiveCount: plan.previousActiveCount,
        nextActiveCount: plan.nextActiveCount,
        pausedCount: plan.pauseIds.length,
        focusedNames: plan.focusedNames,
        expectedCompanyBatchesPerRun: Math.ceil(plan.nextActiveCount / 40),
      },
      null,
      2,
    ),
  );
  if (!apply) {
    console.log("No changes written. Rerun with --apply after reviewing this plan.");
    return null;
  }
  if (plan.pauseIds.length === 0) {
    console.log("Focused catalog already matches; no curation or backup needed.");
    return null;
  }

  const backupFile = await backupFilePath(plan.pauseIds);
  console.log(`Recovery backup: ${backupFile}`);
  await persistCurationPauses(db, plan.pauseIds, backupFile, writeBackupSnapshot, [
    ...plan.activeFocusedIds,
    ...plan.pauseIds,
  ]);
  console.log(`Paused ${plan.pauseIds.length} unrelated active sources. Backup: ${backupFile}`);
  return backupFile;
}

async function restoreCuration(db: Db, file: string): Promise<void> {
  const backup = validateFocusBackup(JSON.parse(await readFile(file, "utf8")) as unknown);
  await withCatalogLock(db, async () => {
    await setActiveState(db, backup, true);
  });
  console.log(`Restored ${backup.length} sources to active.`);
}

async function main(): Promise<void> {
  const args = parseCurationArgs(process.argv.slice(2));
  const db = createDb();
  if (args.mode === "restore") {
    await restoreCuration(db, args.file);
  } else {
    await applyCuration(db, args.mode === "apply");
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
}
