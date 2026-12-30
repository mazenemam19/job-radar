import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { GeminiDecisionInput, GeminiReportInput } from "./student-attribution-report";

export const CACHED_GEMINI_REVIEW_COLUMNS = [
  "job_id",
  "gemini_pass",
  "gemini_reason",
  "prompt_hash",
] as const;

interface GeminiReviewRow {
  job_id: string;
  gemini_pass: boolean;
  gemini_reason: string | null;
  prompt_hash: string;
}

export interface ReviewLoadResult {
  gemini: GeminiReportInput;
  rowsLoaded: number;
  chunksQueried: number;
  conflictingJobs: number;
  error: string | null;
}

function buildDecisionsFromRows(rows: readonly GeminiReviewRow[]): {
  decisions: Record<string, GeminiDecisionInput>;
  conflictingJobs: number;
} {
  const grouped = new Map<string, { passes: Set<boolean>; reasons: string[] }>();
  for (const row of rows) {
    let group = grouped.get(row.job_id);
    if (!group) {
      group = { passes: new Set<boolean>(), reasons: [] };
      grouped.set(row.job_id, group);
    }
    group.passes.add(row.gemini_pass);
    if (row.gemini_reason !== null) group.reasons.push(row.gemini_reason);
  }
  const decisions: Record<string, GeminiDecisionInput> = {};
  let conflictingJobs = 0;
  for (const jobId of [...grouped.keys()].sort((left, right) => left.localeCompare(right))) {
    const group = grouped.get(jobId);
    if (!group) continue;
    if (group.passes.size > 1) {
      conflictingJobs++;
      continue;
    }
    const pass = [...group.passes][0] ?? false;
    const reason = group.reasons.length ? [...group.reasons].sort()[0] : null;
    decisions[jobId] = { pass, reviewed: true, reason };
  }
  return { decisions, conflictingJobs };
}

export async function loadCachedReviews(
  db: SupabaseClient<Database>,
  jobIds: readonly string[],
  promptHash: string,
  chunkSize: number,
): Promise<ReviewLoadResult> {
  const rows: GeminiReviewRow[] = [];
  let chunksQueried = 0;
  const sortedIds = [...jobIds].sort((left, right) => left.localeCompare(right));
  for (let index = 0; index < sortedIds.length; index += chunkSize) {
    const chunk = sortedIds.slice(index, index + chunkSize);
    chunksQueried++;
    const { data, error } = await db
      .from("user_job_gemini_reviews")
      .select(CACHED_GEMINI_REVIEW_COLUMNS.join(","))
      .in("job_id", chunk)
      .eq("prompt_hash", promptHash);
    if (error) {
      return {
        gemini: { evaluated: false, decisions: {} },
        rowsLoaded: rows.length,
        chunksQueried,
        conflictingJobs: 0,
        error: error.message,
      };
    }
    rows.push(...((data ?? []) as unknown as GeminiReviewRow[]));
  }
  const built = buildDecisionsFromRows(rows);
  return {
    gemini: { evaluated: true, decisions: built.decisions },
    rowsLoaded: rows.length,
    chunksQueried,
    conflictingJobs: built.conflictingJobs,
    error: null,
  };
}
