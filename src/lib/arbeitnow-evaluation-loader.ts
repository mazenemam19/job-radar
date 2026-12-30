import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { loadCachedReviews } from "./arbeitnow-evaluation-reviews";
import {
  ARBEITNOW_COMPARISON_COLUMNS,
  ARBEITNOW_RAW_JOB_COLUMNS,
  buildEvaluationQueryMetadata,
  emptyQueryProgress,
  resolveQueryLimits,
  type LoadArbeitnowEvaluationOptions,
  type QueryLimits,
  type QueryProgress,
} from "./arbeitnow-evaluation-query-metadata";
import {
  ARBEITNOW_ATS_TYPE,
  type ArbeitnowComparisonJob,
  type ArbeitnowEvaluationJob,
} from "./arbeitnow-evaluation-types";
import type { LoadedArbeitnowEvaluationData } from "./arbeitnow-evaluation-report-types";

export type { LoadArbeitnowEvaluationOptions } from "./arbeitnow-evaluation-query-metadata";
export {
  ARBEITNOW_COMPARISON_COLUMNS,
  ARBEITNOW_RAW_JOB_COLUMNS,
} from "./arbeitnow-evaluation-query-metadata";

type Db = SupabaseClient<Database>;
type RawJobRow = Database["public"]["Tables"]["raw_jobs"]["Row"];

interface ComparisonRow {
  id: string;
  title: string;
  company: string;
  location: string;
  city: string | null;
  country_code: string | null;
  url: string;
  posted_at: string | null;
  fetched_at: string;
  date_unknown: boolean;
  ats_type: string | null;
  source_name: string | null;
}

function toRawJob(row: RawJobRow): ArbeitnowEvaluationJob {
  return {
    ...(row as unknown as ArbeitnowEvaluationJob),
    posted_at: row.posted_at ?? row.fetched_at,
    posted_at_missing: row.posted_at === null,
  };
}

function toComparisonJob(row: ComparisonRow): ArbeitnowComparisonJob {
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    location: row.location,
    city: row.city,
    countryCode: row.country_code,
    url: row.url,
    postedAt: row.posted_at,
    fetchedAt: row.fetched_at,
    dateUnknown: row.date_unknown,
    atsType: row.ats_type,
    sourceName: row.source_name,
  };
}

function failureResult(
  options: LoadArbeitnowEvaluationOptions,
  limits: QueryLimits,
  progress: QueryProgress,
  jobs: ArbeitnowEvaluationJob[],
  comparisonJobs: ArbeitnowComparisonJob[],
  error: string,
): LoadedArbeitnowEvaluationData {
  return {
    jobs,
    comparisonJobs,
    query: buildEvaluationQueryMetadata(options, limits, progress),
    geminiDecisions: { evaluated: false, decisions: {} },
    error,
  };
}

interface PagedRows<T> {
  rows: T[];
  truncated: boolean;
  error: string | null;
}

async function queryArbeitnowJobs(
  db: Db,
  options: LoadArbeitnowEvaluationOptions,
  limits: QueryLimits,
): Promise<PagedRows<ArbeitnowEvaluationJob>> {
  const collected: ArbeitnowEvaluationJob[] = [];
  let from = 0;
  for (;;) {
    const remaining = limits.jobLimit + 1 - collected.length;
    if (remaining <= 0) break;
    const pageLimit = Math.min(limits.pageSize, remaining);
    const result = await db
      .from("raw_jobs")
      .select(ARBEITNOW_RAW_JOB_COLUMNS.join(","))
      .eq("ats_type", ARBEITNOW_ATS_TYPE)
      .gte("fetched_at", options.windowStart)
      .lte("fetched_at", options.windowEnd)
      .order("fetched_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageLimit - 1);
    if (result.error) return { rows: [], truncated: false, error: result.error.message };
    const rows = (result.data ?? []) as unknown as RawJobRow[];
    collected.push(...rows.map(toRawJob));
    if (rows.length < pageLimit || collected.length > limits.jobLimit) break;
    from += pageLimit;
  }
  return {
    rows: collected.slice(0, limits.jobLimit),
    truncated: collected.length > limits.jobLimit,
    error: null,
  };
}

async function queryComparisonJobs(
  db: Db,
  options: LoadArbeitnowEvaluationOptions,
  limits: QueryLimits,
): Promise<PagedRows<ArbeitnowComparisonJob>> {
  const collected: ArbeitnowComparisonJob[] = [];
  let from = 0;
  for (;;) {
    const remaining = limits.comparisonLimit + 1 - collected.length;
    if (remaining <= 0) break;
    const pageLimit = Math.min(limits.pageSize, remaining);
    const result = await db
      .from("raw_jobs")
      .select(ARBEITNOW_COMPARISON_COLUMNS.join(","))
      .or(`ats_type.is.null,ats_type.neq.${ARBEITNOW_ATS_TYPE}`)
      .gte("fetched_at", options.windowStart)
      .lte("fetched_at", options.windowEnd)
      .order("fetched_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + pageLimit - 1);
    if (result.error) return { rows: [], truncated: false, error: result.error.message };
    const rows = (result.data ?? []) as unknown as ComparisonRow[];
    collected.push(...rows.map(toComparisonJob));
    if (rows.length < pageLimit || collected.length > limits.comparisonLimit) break;
    from += pageLimit;
  }
  return {
    rows: collected.slice(0, limits.comparisonLimit),
    truncated: collected.length > limits.comparisonLimit,
    error: null,
  };
}

export async function loadArbeitnowEvaluationData(
  db: Db,
  options: LoadArbeitnowEvaluationOptions,
): Promise<LoadedArbeitnowEvaluationData> {
  const limits = resolveQueryLimits(options);
  const progress = emptyQueryProgress();
  const jobsResult = await queryArbeitnowJobs(db, options, limits);
  if (jobsResult.error) {
    return failureResult(options, limits, progress, [], [], jobsResult.error);
  }
  progress.jobsLoaded = jobsResult.rows.length;
  progress.jobsTruncated = jobsResult.truncated;

  const comparisonResult = await queryComparisonJobs(db, options, limits);
  if (comparisonResult.error) {
    return failureResult(options, limits, progress, jobsResult.rows, [], comparisonResult.error);
  }
  progress.comparisonLoaded = comparisonResult.rows.length;
  progress.comparisonTruncated = comparisonResult.truncated;

  const reviewResult = await loadCachedReviews(
    db,
    jobsResult.rows.map((job) => job.id),
    options.promptHash,
    limits.reviewChunkSize,
  );
  if (reviewResult.error) {
    return failureResult(
      options,
      limits,
      progress,
      jobsResult.rows,
      comparisonResult.rows,
      reviewResult.error,
    );
  }
  progress.reviewChunks = reviewResult.chunksQueried;
  progress.reviewRows = reviewResult.rowsLoaded;
  progress.reviewTruncated = reviewResult.rowsTruncated;
  progress.conflicts = reviewResult.conflictingJobs;
  return {
    jobs: jobsResult.rows,
    comparisonJobs: comparisonResult.rows,
    query: buildEvaluationQueryMetadata(options, limits, progress),
    geminiDecisions: reviewResult.gemini,
    error: null,
  };
}
