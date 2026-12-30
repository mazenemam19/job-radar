import { canonicalPostingId } from "@/lib/canonical-posting-id";
import type { createAdminClient } from "@/lib/supabase/admin";

type AdminDb = ReturnType<typeof createAdminClient>;

let knownWorkableJobs = new Map<string, string>();

/**
 * Loads every stored Workable job's description into an in-memory map, keyed
 * by raw_jobs.id. One query, scoped to ats_type = 'workable' — not
 * per-company, and not pre-filtered by slug via id string matching, since
 * the shortcode segment of an id isn't known until each company's list call
 * returns.
 */
export async function loadKnownWorkableJobsFromDB(): Promise<void> {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const db = createAdminClient();
  const { data, error } = await db
    .from("raw_jobs")
    .select("id, description")
    .eq("ats_type", "workable");
  if (error) {
    console.error("[known-jobs] loadKnownWorkableJobsFromDB select failed:", error.message);
    return;
  }
  knownWorkableJobs = new Map((data ?? []).map((row) => [row.id, row.description]));
}

/**
 * Returns the stored description for a Workable posting's canonical
 * raw_jobs.id already on file, or undefined if this id hasn't been fetched
 * before this run — the caller needs the actual text, not just a boolean,
 * since it's what gets written back to raw_jobs.description on this run's
 * upsert.
 */
export function getKnownWorkableDescription(canonicalId: string): string | undefined {
  return knownWorkableJobs.get(canonicalId);
}

export interface KnownSmartRecruitersJob {
  description: string;
  hydratedAt: string | null;
}

const SMART_RECRUITERS_PAGE_SIZE = 1000;
const SMART_RECRUITERS_FLUSH_MAX_QUERY_CHARS = 5600;

export interface FlushSmartRecruitersOptions {
  /** Canonical ids confirmed persisted by the raw-job upsert; pending ids outside it are dropped. */
  persistedIds?: ReadonlySet<string>;
}

let knownSmartRecruitersJobs = new Map<string, KnownSmartRecruitersJob>();
let pendingSmartRecruitersHydrations = new Map<string, string>();

function chunkFlushIds(ids: string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const id of ids) {
    const size = encodeURIComponent(id).length + 4;
    if (current.length > 0 && chars + size > SMART_RECRUITERS_FLUSH_MAX_QUERY_CHARS) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(id);
    chars += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Canonical raw_jobs.id for a SmartRecruiters posting, matching the identity
 * the bridge persists for the same provider slug/id.
 */
export function smartRecruitersDescriptionKey(
  slug: string,
  providerId: string,
  url: string,
): string {
  return canonicalPostingId("smartrecruiters", `sr_${slug}_${providerId}`, url);
}

/**
 * Loads the complete SmartRecruiters known-text set with paginated reads,
 * keyed by canonical raw_jobs.id. A failed page clears the cache so the run
 * fails safe by hydrating instead of skipping on an incomplete snapshot.
 */
export async function loadKnownSmartRecruitersJobsFromDB(): Promise<void> {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const db = createAdminClient();
  const loaded = new Map<string, KnownSmartRecruitersJob>();
  let from = 0;
  try {
    for (;;) {
      const { data, error } = await db
        .from("raw_jobs")
        .select("id, description, description_hydrated_at")
        .eq("ats_type", "smartrecruiters")
        .order("id", { ascending: true })
        .range(from, from + SMART_RECRUITERS_PAGE_SIZE - 1);
      if (error) {
        console.error(
          "[known-jobs] loadKnownSmartRecruitersJobsFromDB select failed:",
          error.message,
        );
        knownSmartRecruitersJobs = new Map();
        return;
      }
      const rows = data ?? [];
      for (const row of rows) {
        loaded.set(row.id, {
          description: row.description ?? "",
          hydratedAt: row.description_hydrated_at ?? null,
        });
      }
      if (rows.length < SMART_RECRUITERS_PAGE_SIZE) break;
      from += SMART_RECRUITERS_PAGE_SIZE;
    }
  } catch (err) {
    console.error("[known-jobs] loadKnownSmartRecruitersJobsFromDB threw:", err);
    knownSmartRecruitersJobs = new Map();
    return;
  }
  knownSmartRecruitersJobs = loaded;
}

export function getKnownSmartRecruitersJob(
  canonicalId: string,
): KnownSmartRecruitersJob | undefined {
  return knownSmartRecruitersJobs.get(canonicalId);
}

export function rememberSmartRecruitersDescription(
  canonicalId: string,
  description: string,
  hydratedAt: string = new Date().toISOString(),
): void {
  if (!description.trim()) return;
  knownSmartRecruitersJobs.set(canonicalId, { description, hydratedAt });
  pendingSmartRecruitersHydrations.set(canonicalId, hydratedAt);
}

function retainPersistedPending(persistedIds: ReadonlySet<string>): void {
  for (const id of Array.from(pendingSmartRecruitersHydrations.keys())) {
    if (!persistedIds.has(id)) pendingSmartRecruitersHydrations.delete(id);
  }
}

function groupPendingIdsByTimestamp(): Map<string, string[]> {
  const byTimestamp = new Map<string, string[]>();
  for (const [id, hydratedAt] of pendingSmartRecruitersHydrations) {
    const ids = byTimestamp.get(hydratedAt);
    if (ids) ids.push(id);
    else byTimestamp.set(hydratedAt, [id]);
  }
  return byTimestamp;
}

async function updateHydratedTimestamp(
  db: AdminDb,
  hydratedAt: string,
  ids: string[],
  errors: string[],
): Promise<void> {
  for (const chunk of chunkFlushIds(ids)) {
    const { error } = await db
      .from("raw_jobs")
      .update({ description_hydrated_at: hydratedAt })
      .in("id", chunk);
    if (error) {
      console.error(
        "[known-jobs] flushSmartRecruitersHydrationsToDB update failed:",
        error.message,
      );
      errors.push(`SmartRecruiters hydrated-timestamp update failed: ${error.message}`);
      continue;
    }
    for (const id of chunk) {
      if (pendingSmartRecruitersHydrations.get(id) === hydratedAt) {
        pendingSmartRecruitersHydrations.delete(id);
      }
    }
  }
}

function describeFlushError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function flushSmartRecruitersHydrationsToDB(
  options: FlushSmartRecruitersOptions = {},
): Promise<string[]> {
  const errors: string[] = [];
  if (options.persistedIds) retainPersistedPending(options.persistedIds);
  if (pendingSmartRecruitersHydrations.size === 0) return errors;
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const db = createAdminClient();
  try {
    for (const [hydratedAt, ids] of groupPendingIdsByTimestamp()) {
      await updateHydratedTimestamp(db, hydratedAt, ids, errors);
    }
  } catch (err) {
    console.error("[known-jobs] flushSmartRecruitersHydrationsToDB threw:", err);
    errors.push(`SmartRecruiters hydrated-timestamp update failed: ${describeFlushError(err)}`);
  }
  return errors;
}

export function resetKnownSmartRecruitersDescriptions(): void {
  knownSmartRecruitersJobs = new Map();
  pendingSmartRecruitersHydrations = new Map();
}
