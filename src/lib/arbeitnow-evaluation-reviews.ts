import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { GeminiDecisionInput, GeminiReportInput } from "./student-attribution-report";
import {
  ARBEITNOW_QUERY_CHAR_BUDGET,
  ARBEITNOW_REVIEW_PAGE_SIZE,
  ARBEITNOW_REVIEW_ROW_LIMIT,
} from "./arbeitnow-evaluation-types";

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
  rowsTruncated: boolean;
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

function chunkReviewIds(ids: string[], maxCount: number): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const id of ids) {
    const size = encodeURIComponent(id).length + 4;
    if (
      current.length > 0 &&
      (current.length >= maxCount || chars + size > ARBEITNOW_QUERY_CHAR_BUDGET)
    ) {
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

export async function loadCachedReviews(
  db: SupabaseClient<Database>,
  jobIds: readonly string[],
  promptHash: string,
  chunkSize: number,
): Promise<ReviewLoadResult> {
  const rows: GeminiReviewRow[] = [];
  let chunksQueried = 0;
  let rowsTruncated = false;
  const sortedIds = [...jobIds].sort((left, right) => left.localeCompare(right));
  const chunks = chunkReviewIds(sortedIds, Math.max(1, chunkSize));
  outer: for (const chunk of chunks) {
    chunksQueried++;
    for (let from = 0; ; from += ARBEITNOW_REVIEW_PAGE_SIZE) {
      const remaining = ARBEITNOW_REVIEW_ROW_LIMIT + 1 - rows.length;
      if (remaining <= 0) {
        rowsTruncated = true;
        break outer;
      }
      const pageLimit = Math.min(ARBEITNOW_REVIEW_PAGE_SIZE, remaining);
      const { data, error } = await db
        .from("user_job_gemini_reviews")
        .select(CACHED_GEMINI_REVIEW_COLUMNS.join(","))
        .in("job_id", chunk)
        .eq("prompt_hash", promptHash)
        .order("job_id", { ascending: true })
        .order("gemini_pass", { ascending: true })
        .range(from, from + pageLimit - 1);
      if (error) {
        return {
          gemini: { evaluated: false, decisions: {} },
          rowsLoaded: rows.length,
          rowsTruncated,
          chunksQueried,
          conflictingJobs: 0,
          error: error.message,
        };
      }
      const page = (data ?? []) as unknown as GeminiReviewRow[];
      rows.push(...page);
      if (rows.length > ARBEITNOW_REVIEW_ROW_LIMIT) {
        rowsTruncated = true;
        break outer;
      }
      if (page.length < pageLimit) break;
    }
  }
  if (rows.length > ARBEITNOW_REVIEW_ROW_LIMIT) rows.splice(ARBEITNOW_REVIEW_ROW_LIMIT);
  const built = buildDecisionsFromRows(rows);
  return {
    gemini: { evaluated: true, decisions: built.decisions },
    rowsLoaded: rows.length,
    rowsTruncated,
    chunksQueried,
    conflictingJobs: built.conflictingJobs,
    error: null,
  };
}
