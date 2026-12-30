import type { ATSType, JobEmploymentType, JobMode } from "./types";
import type {
  SourceFetchAttemptRecord,
  SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";

export const SOURCE_BASELINE_REPORT_VERSION = 1 as const;
export const SOURCE_BASELINE_OUTPUT_VERSION = "source-baseline-report-v1";
export const SOURCE_BASELINE_QUERY_VERSION = "source-baseline-queries-v1";
export const SOURCE_BASELINE_REQUIRED_WINDOW_DAYS = 14;
export const SOURCE_BASELINE_REQUIRED_COMPLETE_ROTATIONS = 4;

export const SOURCE_BASELINE_LEGACY_EXCLUSION_DEFINITION =
  "New counts only include raw_jobs rows with first_seen_basis = 'observed' and a non-null first_seen_at. Legacy rows (first_seen_basis = 'legacy_baseline' or null first_seen_at) are excluded from new counts, new facets and first-seen latency even when a legacy marker was initialized or a legacy id appears in new_job_ids.";

export const SOURCE_BASELINE_ROTATION_DEFINITION =
  "Cursor rotation follows dispatch-cursor.ts: canonical tasks are active companies ordered by created_at asc, id asc, with local before global; the first in-window run infers its cyclic start from its contiguous attempt set, later runs resume after the last contiguous started task, and a full rotation starts/ends at a canonical wrap with every canonical task started at least once inside the segment. Coverage uses the current active catalog snapshot, so sources deactivated mid-window appear only as orphans.";

export const SOURCE_BASELINE_FACET_DEFINITION =
  "DE facets use raw_jobs.country_code normalized through the existing country-code helper; student facets use raw_jobs.employment_types and the existing student-evidence helper. No Gemini review, user profile or per-user filtering is applied.";

export const SOURCE_BASELINE_HISTORICAL_SNAPSHOT_CONTEXT =
  "Historical 33-run snapshot context only, never a causal baseline: older 47,375 fetched rows were repeated response stock, and concurrent connectors may alter the catalog mid-window.";

export const SOURCE_BASELINE_ATTEMPT_COLUMNS = [
  "run_id",
  "trigger",
  "company_id",
  "company_name",
  "ats_type",
  "slug",
  "mode",
  "state",
  "selected_at",
  "started_at",
  "completed_at",
  "duration_ms",
  "error_class",
  "error_message",
  "cooldown_blocked",
  "budget_exceeded",
  "provider_raw_count",
  "normalized_count",
  "valid_empty_count",
  "request_attempts",
  "initial_request_count",
  "retry_count",
  "retry_after_429_count",
  "list_request_count",
  "page_request_count",
  "detail_request_count",
  "cache_hit_detail_count",
  "request_duration_ms",
  "status_class_counts",
  "persisted_count",
  "upsert_failure_count",
  "lineage_enabled",
  "new_count",
  "changed_count",
  "unchanged_count",
  "new_de_count",
  "new_student_count",
  "new_de_student_count",
  "partial_persist",
  "new_job_ids",
  "unpersisted_job_ids",
] as const;

export const SOURCE_BASELINE_POSTING_COLUMNS = [
  "id",
  "posted_at",
  "first_seen_at",
  "first_seen_basis",
  "date_unknown",
  "country_code",
  "employment_types",
  "title",
  "description",
] as const;

export const SOURCE_BASELINE_CATALOG_COLUMNS = [
  "id",
  "name",
  "ats",
  "slug",
  "created_at",
  "pipeline_local",
  "pipeline_global",
  "is_active",
] as const;

export type RawJobFirstSeenBasis = "observed" | "legacy_baseline";

export interface SourceBaselinePostingFact {
  jobId: string;
  postedAt: string | null;
  firstSeenAt: string | null;
  firstSeenBasis: RawJobFirstSeenBasis;
  dateUnknown: boolean;
  countryCode: string | null;
  employmentTypes: JobEmploymentType[];
  title: string;
  description: string;
}

export interface SourceBaselineCatalogSource {
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  createdAt: string;
  pipelineLocal: boolean;
  pipelineGlobal: boolean;
  isActive: boolean;
}

export interface SourceBaselineReportInput {
  windowStart: string;
  windowEnd: string;
  generatedAt?: string;
  attempts: SourceFetchAttemptRecord[];
  postings?: SourceBaselinePostingFact[];
  catalog?: SourceBaselineCatalogSource[];
}

export interface SourceBaselineReconciliation {
  requestAttemptsMinusInitialAndRetry: number;
  requestAttemptsMinusKindCounts: number;
  lineageEnabledAttempts: number;
  lineageDisabledAttempts: number;
  normalizedMinusPersistedMinusUpsertFailure: number;
  persistedMinusRecordedOutcomesForLineageEnabled: number;
  unpersistedIdCountMinusUpsertFailure: number;
  partialPersistAttempts: number;
  unpersistedJobIdCount: number;
}

export interface SourceBaselineAttemptTotals {
  attempts: number;
  byState: Record<SourceFetchAttemptState, number>;
  byMode: Record<JobMode, number>;
  requestAttempts: number;
  initialRequestCount: number;
  retryCount: number;
  retryAfter429Count: number;
  listRequestCount: number;
  pageRequestCount: number;
  detailRequestCount: number;
  cacheHitDetailCount: number;
  requestDurationMs: number;
  providerRawCount: number;
  normalizedCount: number;
  persistedCount: number;
  upsertFailureCount: number;
  unpersistedJobIdCount: number;
  partialPersistAttempts: number;
  lineageEnabledAttempts: number;
  lineageDisabledAttempts: number;
  changedCount: number;
  unchangedCount: number;
  recordedNewCount: number;
  recordedNewDeCount: number;
  recordedNewStudentCount: number;
  recordedNewDeStudentCount: number;
  confirmedNewCount: number;
  confirmedNewDeCount: number;
  confirmedNewStudentCount: number;
  confirmedNewDeStudentCount: number;
  legacyExcludedNewJobIdCount: number;
  unresolvedNewJobIdCount: number;
  duplicateNewJobIdCount: number;
  newPerAttempt: number;
  newDePerAttempt: number;
  newStudentPerAttempt: number;
  newDeStudentPerAttempt: number;
  newPerRequest: number;
  newDePerRequest: number;
  newStudentPerRequest: number;
  newDeStudentPerRequest: number;
  reconciliation: SourceBaselineReconciliation;
}

export interface SourceBaselineLastAttempt {
  runId: string;
  selectedAt: string;
  completedAt: string | null;
  state: SourceFetchAttemptState;
  errorClass: string | null;
  durationMs: number | null;
  ageMsFromWindowEnd: number;
  ageHoursFromWindowEnd: number;
}

export interface SourceBaselineSourceRow {
  key: string;
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  mode: JobMode;
  inCatalog: boolean;
  totals: SourceBaselineAttemptTotals;
  lastAttempt: SourceBaselineLastAttempt | null;
  emptyStreak: number;
  errorStreak: number;
}

export interface SourceBaselineLatencyBucket {
  label: string;
  maxMs: number | null;
  count: number;
}

export interface SourceBaselineFirstSeenLatency {
  sampleCount: number;
  excludedLegacyBasisCount: number;
  excludedNullFirstSeenCount: number;
  excludedMissingPostingCount: number;
  excludedDateUnknownCount: number;
  excludedMissingProviderDateCount: number;
  minMs: number | null;
  p25Ms: number | null;
  medianMs: number | null;
  p75Ms: number | null;
  p90Ms: number | null;
  maxMs: number | null;
  averageMs: number | null;
  buckets: SourceBaselineLatencyBucket[];
}

export interface SourceBaselineCohorts {
  byLastAttemptState: Record<SourceFetchAttemptState | "none", number>;
  emptyLastAttemptKeys: string[];
  errorLastAttemptKeys: string[];
  skippedLastAttemptKeys: string[];
  trailingEmptySourceKeys: string[];
  trailingErrorSourceKeys: string[];
  emptyAttemptCount: number;
  failedAttemptCount: number;
  persistFailedAttemptCount: number;
  skippedAttemptCount: number;
}
