import { CACHED_GEMINI_REVIEW_COLUMNS } from "./arbeitnow-evaluation-reviews";
import {
  ARBEITNOW_ATS_TYPE,
  ARBEITNOW_COMPARISON_JOB_LIMIT,
  ARBEITNOW_QUERY_PAGE_SIZE,
  ARBEITNOW_REPORT_JOB_LIMIT,
  ARBEITNOW_REVIEW_AGGREGATION_POLICY,
  ARBEITNOW_REVIEW_CHUNK_SIZE,
  ARBEITNOW_REVIEW_ROW_LIMIT,
  type ArbeitnowEvaluationQueryMetadata,
} from "./arbeitnow-evaluation-types";

export const ARBEITNOW_RAW_JOB_COLUMNS = [
  "id",
  "title",
  "company",
  "location",
  "country",
  "country_code",
  "city",
  "country_flag",
  "url",
  "description",
  "posted_at",
  "fetched_at",
  "date_unknown",
  "is_remote",
  "salary",
  "mode",
  "visa_sponsorship",
  "source_name",
  "ats_type",
  "created_at",
  "workplace_type",
  "employment_types",
  "source_country_code",
  "work_authorization_status",
  "work_authorization_evidence",
  "language_requirements",
  "language_evidence",
  "source_location",
] as const;

export const ARBEITNOW_COMPARISON_COLUMNS = [
  "id",
  "title",
  "company",
  "location",
  "city",
  "country_code",
  "url",
  "posted_at",
  "fetched_at",
  "date_unknown",
  "ats_type",
  "source_name",
] as const;

export interface LoadArbeitnowEvaluationOptions {
  windowStart: string;
  windowEnd: string;
  promptHash: string;
  jobLimit?: number;
  comparisonLimit?: number;
  reviewChunkSize?: number;
}

export interface QueryLimits {
  jobLimit: number;
  comparisonLimit: number;
  reviewChunkSize: number;
  pageSize: number;
}

export interface QueryProgress {
  jobsLoaded: number;
  jobsTruncated: boolean;
  comparisonLoaded: number;
  comparisonTruncated: boolean;
  reviewChunks: number;
  reviewRows: number;
  reviewTruncated: boolean;
  conflicts: number;
}

export function resolveQueryLimits(options: LoadArbeitnowEvaluationOptions): QueryLimits {
  return {
    jobLimit: options.jobLimit ?? ARBEITNOW_REPORT_JOB_LIMIT,
    comparisonLimit: options.comparisonLimit ?? ARBEITNOW_COMPARISON_JOB_LIMIT,
    reviewChunkSize: options.reviewChunkSize ?? ARBEITNOW_REVIEW_CHUNK_SIZE,
    pageSize: ARBEITNOW_QUERY_PAGE_SIZE,
  };
}

export function emptyQueryProgress(): QueryProgress {
  return {
    jobsLoaded: 0,
    jobsTruncated: false,
    comparisonLoaded: 0,
    comparisonTruncated: false,
    reviewChunks: 0,
    reviewRows: 0,
    reviewTruncated: false,
    conflicts: 0,
  };
}

export function buildEvaluationQueryMetadata(
  options: LoadArbeitnowEvaluationOptions,
  limits: QueryLimits,
  progress: QueryProgress,
): ArbeitnowEvaluationQueryMetadata {
  return {
    table: "raw_jobs",
    atsType: ARBEITNOW_ATS_TYPE,
    windowField: "fetched_at",
    filters: {
      atsType: ARBEITNOW_ATS_TYPE,
      fetchedAtGte: options.windowStart,
      fetchedAtLte: options.windowEnd,
    },
    columns: ARBEITNOW_RAW_JOB_COLUMNS,
    order: ["fetched_at desc", "id asc"],
    pageSize: limits.pageSize,
    jobLimit: limits.jobLimit,
    jobsLoaded: progress.jobsLoaded,
    truncated: progress.jobsTruncated,
    comparison: {
      table: "raw_jobs",
      filters: {
        atsTypeNot: ARBEITNOW_ATS_TYPE,
        atsTypeNullIncluded: true,
        fetchedAtGte: options.windowStart,
        fetchedAtLte: options.windowEnd,
      },
      columns: ARBEITNOW_COMPARISON_COLUMNS,
      order: ["fetched_at desc", "id asc"],
      pageSize: limits.pageSize,
      limit: limits.comparisonLimit,
      jobsLoaded: progress.comparisonLoaded,
      truncated: progress.comparisonTruncated,
    },
    cachedGemini: {
      table: "user_job_gemini_reviews",
      columns: CACHED_GEMINI_REVIEW_COLUMNS,
      promptHash: options.promptHash,
      aggregationPolicy: ARBEITNOW_REVIEW_AGGREGATION_POLICY,
      chunkSize: limits.reviewChunkSize,
      chunksQueried: progress.reviewChunks,
      rowsLoaded: progress.reviewRows,
      rowLimit: ARBEITNOW_REVIEW_ROW_LIMIT,
      rowsTruncated: progress.reviewTruncated,
      conflictingJobs: progress.conflicts,
      selectsPrivateUserFields: false,
    },
  };
}
