import type { WorkingStudentEvidenceCategory } from "./employment-evidence";
import type { GeminiReportInput } from "./student-attribution-report";
import type { CohortAttributionSummary } from "./student-attribution-types";
import type { RawJob, ResolvedSettings } from "./types";

export const ARBEITNOW_EVALUATION_REPORT_VERSION = 1;
export const ARBEITNOW_ATS_TYPE = "arbeitnow";
export const ARBEITNOW_SOURCE_NAME = "Arbeitnow";
export const ARBEITNOW_AUDIT_SAMPLE_LIMIT = 50;
export const ARBEITNOW_DAY_MS = 86_400_000;
export const ARBEITNOW_DEFAULT_WINDOW_DAYS = 28;
export const ARBEITNOW_REPORT_JOB_LIMIT = 5000;
export const ARBEITNOW_COMPARISON_JOB_LIMIT = 5000;
export const ARBEITNOW_REVIEW_CHUNK_SIZE = 150;
export const ARBEITNOW_REVIEW_ROW_LIMIT = 5000;
export const ARBEITNOW_REVIEW_PAGE_SIZE = 1000;
export const ARBEITNOW_QUERY_PAGE_SIZE = 1000;
export const ARBEITNOW_QUERY_CHAR_BUDGET = 5600;
export const ARBEITNOW_REVIEW_AGGREGATION_POLICY =
  "all_users_with_prompt_hash; conflicting pass/fail decisions are omitted and counted";

export type ArbeitnowEvaluationJob = RawJob & { posted_at_missing?: boolean };

export const ARBEITNOW_OFFICIAL_REFERENCES = {
  api: "https://www.arbeitnow.com/blog/job-board-api",
  terms: "https://www.arbeitnow.com/terms",
} as const;

export const ARBEITNOW_REGION_CANONICAL_CITIES = [
  "Erlangen",
  "Nürnberg",
  "Fürth",
  "Buckenhof",
] as const;

export const ARBEITNOW_STAGE_ORDER = [
  "fetched_window",
  "effective_fresh",
  "after_workplace_filter",
  "after_employment_filter",
  "after_source_country_filter",
  "after_location_filter",
  "quick_text",
  "after_settings_filter",
  "after_global_mode",
  "pre_gemini",
  "gemini_cached",
  "scored",
  "displayed",
] as const;

export type ArbeitnowStageKey = (typeof ARBEITNOW_STAGE_ORDER)[number];

export const ARBEITNOW_AUDIT_LABELS = [
  "confirmed_student_title",
  "confirmed_student_provider",
  "uncertain_student_body",
  "broad_internship_part_time",
  "not_student",
  "needs_review",
] as const;

export type ArbeitnowAuditLabel = (typeof ARBEITNOW_AUDIT_LABELS)[number];

export interface ArbeitnowAuditLabelInput {
  jobId: string;
  label: ArbeitnowAuditLabel;
}

export interface ArbeitnowComparisonJob {
  id: string;
  title: string;
  company: string;
  location: string;
  city: string | null;
  countryCode: string | null;
  url: string;
  postedAt: string | null;
  fetchedAt: string;
  dateUnknown: boolean;
  atsType: string | null;
  sourceName: string | null;
}

export interface ArbeitnowEvaluationProfileInput {
  label: string;
  settings: ResolvedSettings;
  gemini?: GeminiReportInput;
}

export interface ArbeitnowEvaluationQueryMetadata {
  table: "raw_jobs";
  atsType: typeof ARBEITNOW_ATS_TYPE;
  windowField: "fetched_at";
  filters: {
    atsType: typeof ARBEITNOW_ATS_TYPE;
    fetchedAtGte: string;
    fetchedAtLte: string;
    modes?: ("local" | "global")[];
  };
  columns: readonly string[];
  order: readonly string[];
  pageSize: number;
  jobLimit: number;
  jobsLoaded: number;
  truncated: boolean;
  comparison: {
    table: "raw_jobs";
    filters: {
      atsTypeNot: typeof ARBEITNOW_ATS_TYPE;
      atsTypeNullIncluded: true;
      fetchedAtGte: string;
      fetchedAtLte: string;
    };
    columns: readonly string[];
    order: readonly string[];
    pageSize: number;
    limit: number;
    jobsLoaded: number;
    truncated: boolean;
  };
  cachedGemini: {
    table: "user_job_gemini_reviews";
    columns: readonly ["job_id", "gemini_pass", "gemini_reason", "prompt_hash"];
    promptHash: string;
    aggregationPolicy: typeof ARBEITNOW_REVIEW_AGGREGATION_POLICY;
    chunkSize: number;
    chunksQueried: number;
    rowsLoaded: number;
    rowLimit: number;
    rowsTruncated: boolean;
    conflictingJobs: number;
    selectsPrivateUserFields: false;
  };
}

export interface ArbeitnowEvaluationReportInput {
  generatedAt: string;
  windowStart: string;
  windowEnd: string;
  profiles: ArbeitnowEvaluationProfileInput[];
  jobs: ArbeitnowEvaluationJob[];
  comparisonJobs?: ArbeitnowComparisonJob[];
  auditLabels?: ArbeitnowAuditLabelInput[];
  query: ArbeitnowEvaluationQueryMetadata;
}

export interface ArbeitnowSlugSummary {
  fetchedRows: number;
  fetchedSlugRows: number;
  uniqueSlugs: number;
  duplicateSlugRows: number;
  duplicateSlugGroups: number;
  missingSlugRows: number;
  uniqueCanonicalIds: number;
  slugSource: "url_path_last_segment";
}

export interface ArbeitnowObservationBatch {
  fetchedAt: string;
  rowCount: number;
}

export interface ArbeitnowEnumerationGap {
  fromFetchedAt: string;
  toFetchedAt: string;
  gapHours: number;
}

export interface ArbeitnowEnumerationSummary {
  observationBatches: ArbeitnowObservationBatch[];
  enumerationGaps: ArbeitnowEnumerationGap[];
  maxGapHours: number | null;
  oldestEnumeratedEffectiveAt: string | null;
  newestEnumeratedEffectiveAt: string | null;
  oldestEnumeratedAgeDays: number | null;
}

export interface ArbeitnowEvidenceDistinctions {
  titleExplicitStudentRoles: number;
  providerStoredTagPresumedStudentRoles: number;
  uncertainBodyStudentLabels: number;
  uncertainAssistantLabels: number;
  broadInternshipsOrPartTimeWithoutConfidentStudentEvidence: number;
  noStudentEvidence: number;
  confidentStudentRoles: number;
  broadInternshipsOrPartTimeAnyEvidence: number;
}

export const ARBEITNOW_EVIDENCE_SOURCES = [
  "provider_metadata",
  "title_or_heading",
  "body_uncertain",
  "assistant_uncertain",
  "none",
] as const;

export type ArbeitnowEvidenceSourceLabel = (typeof ARBEITNOW_EVIDENCE_SOURCES)[number];

export const ARBEITNOW_EXCLUSIVE_EVIDENCE_CATEGORIES = [
  "title_explicit_student",
  "provider_presumed_student",
  "uncertain_body_student",
  "uncertain_assistant_student",
  "broad_internship_part_time",
  "non_student_other",
] as const;

export type ArbeitnowExclusiveEvidenceCategory =
  (typeof ARBEITNOW_EXCLUSIVE_EVIDENCE_CATEGORIES)[number];

export interface ArbeitnowJobEvidence {
  category: WorkingStudentEvidenceCategory;
  confidentStudent: boolean;
  sourceLabel: ArbeitnowEvidenceSourceLabel;
  exclusiveCategory: ArbeitnowExclusiveEvidenceCategory;
  storedTaggedWorkingStudent: boolean;
  titleMatched: boolean;
  bodyOnlyMatched: boolean;
  assistantMatched: boolean;
  broadInternshipOrPartTime: boolean;
}

export interface ArbeitnowEvidenceSection {
  total: number;
  byWorkingStudentEvidence: Record<WorkingStudentEvidenceCategory, number>;
  byEvidenceSource: Record<ArbeitnowEvidenceSourceLabel, number>;
  signalCounts: {
    storedTaggedWorkingStudent: number;
    titleMatched: number;
    bodyOnlyMatched: number;
    assistantMatched: number;
  };
  distinctions: ArbeitnowEvidenceDistinctions;
  provenance: {
    employmentTypes: "raw_jobs.employment_types";
    classification: "employment-evidence.classifyStoredEmploymentEvidence";
  };
}

export interface ArbeitnowRegionBreakdown {
  total: number;
  resolvedDe: number;
  unresolvedCountry: number;
  otherResolvedCountry: number;
  byCountry: Record<string, number>;
  erlangenNuremberg: {
    canonicalCities: readonly string[];
    resolvedDeRegional: number;
    unresolvedCountryRegional: number;
    otherCountryRegional: number;
    byCanonicalCityResolvedDe: Record<string, number>;
  };
}

export interface ArbeitnowStageBreakdowns {
  byWorkingStudentEvidence: Record<WorkingStudentEvidenceCategory, number>;
  byCountry: Record<string, number>;
  erlangenNurembergResolvedDe: number;
  titleExplicitStudentRoles: number;
  providerStoredTagPresumedStudentRoles: number;
  uncertainBodyStudentLabels: number;
  broadInternshipsOrPartTimeWithoutConfidentStudentEvidence: number;
}

export interface ArbeitnowStage {
  key: ArbeitnowStageKey;
  count: number | null;
  deltaFromPrevious: number | null;
  breakdowns: ArbeitnowStageBreakdowns | null;
  unknownReason: string | null;
}

export interface ArbeitnowPreGeminiBreakdown {
  total: number;
  resolvedDe: number;
  unresolvedCountry: number;
  regionalResolvedDe: number;
  exclusiveCategories: {
    titleExplicitStudent: number;
    providerPresumedStudent: number;
    uncertainBodyStudent: number;
    uncertainAssistantStudent: number;
    broadInternshipPartTime: number;
    nonStudentOther: number;
  };
  confirmedDeStudentCompatible: number;
  confirmedDeStudentCompatibleDistinctExactKeys: number;
  confirmedDeNonStudent: number;
  confirmedDeBroadInternshipPartTime: number;
}

export interface ArbeitnowGeminiSummary {
  evaluated: boolean;
  decisionSource: "cached_gemini_reviews_only";
  availableDecisionCount: number;
  missingDecisionCount: number;
  passedAvailableCount: number;
  passedDecisionCount: number | null;
  unknownReason: string | null;
}

export interface ArbeitnowProfileEvaluation {
  label: string;
  targetCountryCode: "DE";
  stages: ArbeitnowStage[];
  attribution: CohortAttributionSummary;
  preGemini: ArbeitnowPreGeminiBreakdown;
  gemini: ArbeitnowGeminiSummary;
  scoredCount: number | null;
  displayedCount: number | null;
}
