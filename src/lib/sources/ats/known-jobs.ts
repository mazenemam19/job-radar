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
