import type { createAdminClient } from "../supabase/admin";
import { enabledModes, hasLocationToConfirm, selectPreGeminiCandidates } from "../dashboard-route";
import { fetchFilteredRawJobs } from "../raw-jobs-query";
import { scoreJob, mergeJobs, jobIdentity } from "../scoring";
import { hashPrompt, loadCachedDecisions } from "../gemini-review-cache";
import type { ResolvedSettings, ScoredJob } from "../types";

type AdminDb = ReturnType<typeof createAdminClient>;

export const CANDIDATE_EMAIL_TOP_N = 10;

export interface EmailCandidateSet {
  /** New candidates past every non-Gemini gate, score-descending, capped at the top N. */
  jobs: ScoredJob[];
  /** Every pre-Gemini candidate for this user, including ones already emailed. */
  candidateCount: number;
  /** Candidates beyond the top-N cap — rendered as "+K more in your feed". */
  remainingCount: number;
  /** Current candidates with a cached AI-filter pass under the user's prompt. */
  aiFilterPassedCount: number;
}

/**
 * Computes the job-alert email's candidate set: the dashboard's pre-Gemini
 * pipeline (same RPC, same gates) minus the AI-filter stage, minus jobs this
 * user was already emailed (a job appears in at most one email per user),
 * scored with pre-Gemini semantics. Zero Gemini API calls — the review-cache
 * annotation reads persisted decisions only.
 */
export async function computeEmailCandidateSet(
  db: AdminDb,
  userId: string,
  settings: ResolvedSettings,
): Promise<EmailCandidateSet> {
  const empty: EmailCandidateSet = {
    jobs: [],
    candidateCount: 0,
    remainingCount: 0,
    aiFilterPassedCount: 0,
  };

  const { jobs: rawJobs } = await fetchFilteredRawJobs(enabledModes(settings), settings);
  const candidates = selectPreGeminiCandidates(rawJobs, settings);
  if (candidates.length === 0) return empty;

  const candidateIds = candidates.map((job) => job.id);
  const { data: alreadyEmailed } = await db
    .from("user_emailed_job_candidates")
    .select("job_id, raw_jobs(url)")
    .eq("user_id", userId)
    .in("job_id", candidateIds);
  const emailedRows = (
    (alreadyEmailed ?? []) as Array<{
      job_id: string;
      raw_jobs: { url: string } | null;
    }>
  ).map((row) => jobIdentity({ id: row.job_id, url: row.raw_jobs?.url ?? "" }));
  const emailedIdentities = new Set(emailedRows);
  const freshJobs = candidates.filter((job) => !emailedIdentities.has(jobIdentity(job)));

  // Pre-Gemini scoring semantics: candidates pass by default until the
  // user's dashboard applies the AI filter (matches buildFeed's no-key path).
  // mergeJobs both dedupes near-identical postings and sorts by score.
  const scored = mergeJobs(
    [],
    freshJobs.flatMap((job) => {
      const scoredJob = scoreJob(job, settings, true, null, false, false);
      return scoredJob && scoredJob.total_score > 0 ? [scoredJob] : [];
    }),
  );

  // The dashboard's confirmed feed excludes postings whose country is unknown
  // while the profile pins locations (they land in "Location needs review");
  // the email announces the same confirmed set so its claims match the feed.
  const confirmed = scored.filter((job) => !(hasLocationToConfirm(settings) && !job.country_code));

  const decisions = await loadCachedDecisions(
    db,
    userId,
    candidateIds,
    hashPrompt(settings.gemini_filter_prompt),
  );
  const aiFilterPassedCount = [...decisions.values()].filter((d) => d.pass).length;

  return {
    jobs: confirmed.slice(0, CANDIDATE_EMAIL_TOP_N),
    candidateCount: candidates.length,
    remainingCount: Math.max(0, confirmed.length - CANDIDATE_EMAIL_TOP_N),
    aiFilterPassedCount,
  };
}

/**
 * Marks jobs as emailed so the next run skips them. Written only after a
 * successful send: a rare duplicate email is preferable to a job that is
 * never announced.
 */
export async function recordEmailedCandidates(
  db: AdminDb,
  userId: string,
  jobIds: string[],
): Promise<void> {
  if (jobIds.length === 0) return;

  const { error } = await db.from("user_emailed_job_candidates").upsert(
    jobIds.map((job_id) => ({
      user_id: userId,
      job_id,
      emailed_at: new Date().toISOString(),
    })),
    { onConflict: "user_id,job_id", ignoreDuplicates: true },
  );

  if (error) {
    console.error(`[cron email] Failed to record emailed candidates: ${error.message}`);
  }
}
