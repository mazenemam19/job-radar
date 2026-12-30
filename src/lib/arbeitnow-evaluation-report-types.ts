import type { WorkingStudentEvidenceCategory } from "./employment-evidence";
import type { GeminiReportInput } from "./student-attribution-report";
import {
  ARBEITNOW_ATS_TYPE,
  ARBEITNOW_EVALUATION_REPORT_VERSION,
  ARBEITNOW_OFFICIAL_REFERENCES,
  ARBEITNOW_SOURCE_NAME,
  type ArbeitnowAuditLabel,
  type ArbeitnowComparisonJob,
  type ArbeitnowEnumerationSummary,
  type ArbeitnowEvaluationJob,
  type ArbeitnowEvaluationQueryMetadata,
  type ArbeitnowEvidenceSection,
  type ArbeitnowProfileEvaluation,
  type ArbeitnowRegionBreakdown,
  type ArbeitnowSlugSummary,
} from "./arbeitnow-evaluation-types";

export interface ArbeitnowDistinctCounts {
  fetchedRows: number;
  distinctEmployers: number;
  distinctTitles: number;
  distinctEmployerTitlePairs: number;
  distinctEmployerTitleCanonicalCityKeys: number;
  exactKeyEligibleRows: number;
  missingCompanyRows: number;
  missingTitleRows: number;
  missingCityRows: number;
}

export interface ArbeitnowDuplicateJob {
  id: string;
  source: "arbeitnow" | "other";
  atsType: string | null;
  sourceName: string | null;
  url: string;
  title: string;
  company: string;
  city: string | null;
  canonicalCity: string;
  postedAt: string | null;
  fetchedAt: string;
  dateUnknown: boolean;
  isPrimaryEmployerAts: boolean;
}

export interface ArbeitnowDuplicateCandidateGroup {
  exactKey: string;
  normalizedCompany: string;
  normalizedTitle: string;
  canonicalCity: string;
  cityIdentityKey: string;
  arbeitnowJobs: ArbeitnowDuplicateJob[];
  comparisonJobs: ArbeitnowDuplicateJob[];
  alternateLinks: string[];
  primaryEmployerAtsPresent: boolean;
  primaryEmployerAtsJobs: ArbeitnowDuplicateJob[];
  dateInspection: {
    arbeitnowPostedAt: string[];
    comparisonPostedAt: string[];
    arbeitnowFetchedAt: string[];
    comparisonFetchedAt: string[];
  };
  note: "exact_key_candidate_only_not_confirmed_syndication";
}

export interface ArbeitnowDuplicateSection {
  exactKeyDefinition: "normalized company + normalized title + canonical city identity";
  internalDuplicateGroups: ArbeitnowDuplicateCandidateGroup[];
  crossSourceDuplicateCandidateGroups: ArbeitnowDuplicateCandidateGroup[];
  internalDuplicateCandidateCount: number;
  crossSourceDuplicateCandidateGroupCount: number;
  crossSourceArbeitnowJobCount: number;
  olderOverlapReference: {
    count: 39;
    role: "lower_bound_snapshot_not_merge_target";
  };
  policy: {
    fuzzyMerge: false;
    autoDelete: false;
    claimsAllSimilaritiesAreDuplicates: false;
  };
}

export interface ArbeitnowAuditSampleItem {
  jobId: string;
  slug: string | null;
  title: string;
  company: string;
  canonicalCity: string;
  countryCode: string | null;
  effectiveFresh: boolean;
  workingStudentEvidenceCategory: WorkingStudentEvidenceCategory;
  employmentTypes: string[];
  manualLabel: ArbeitnowAuditLabel | null;
}

export interface ArbeitnowAuditManualCounts {
  labeledCount: number;
  confirmedCount: number;
  uncertainCount: number;
  broadCount: number;
  rejectedCount: number;
  precision: number | null;
  uncertainFraction: number | null;
  countsByLabel: Record<ArbeitnowAuditLabel, number>;
}

export interface ArbeitnowAuditSection {
  source: typeof ARBEITNOW_SOURCE_NAME;
  sampleLimit: number;
  totalEligible: number;
  sampleCount: number;
  sampleTruncated: boolean;
  labelsProvided: number;
  labelsApplied: number;
  labelsIgnoredOutsideSampleOrInvalid: number;
  labelsTruncated: boolean;
  sample: ArbeitnowAuditSampleItem[];
  manual: ArbeitnowAuditManualCounts;
}

export interface ArbeitnowFractionEntry {
  count: number;
  ofFetched: number | null;
  ofEffectiveFresh: number | null;
  ofResolvedDe: number | null;
}

export interface ArbeitnowCandidateSummary {
  jobId: string;
  slug: string | null;
  title: string;
  company: string;
  canonicalCity: string;
  evidenceCategory: WorkingStudentEvidenceCategory;
}

export interface ArbeitnowDecisionSummary {
  primaryProfileLabel: string;
  confirmedDeStudentCompatiblePreGemini: {
    rawJobCount: number;
    distinctSlugCount: number;
    distinctExactKeyCount: number;
    hasAny: boolean;
    candidates: ArbeitnowCandidateSummary[];
  };
  uncertainBodyStudentPreGeminiCount: number;
  nonStudentGermanyFrontendPreGemini: {
    resolvedDePreGeminiCount: number;
    nonStudentCount: number;
    broadInternshipPartTimeCount: number;
    distinctExactKeyCount: number;
    valueJustification: "owner_decision_required";
  };
  ownerDecision: {
    required: true;
    options: readonly ["continue", "stop_expansion"];
    automatedDecision: null;
  };
  olderOverlapReference: {
    count: 39;
    role: "lower_bound_snapshot_not_merge_target";
  };
}

export interface ArbeitnowEvaluationReport {
  reportVersion: typeof ARBEITNOW_EVALUATION_REPORT_VERSION;
  source: {
    name: typeof ARBEITNOW_SOURCE_NAME;
    atsType: typeof ARBEITNOW_ATS_TYPE;
    officialApiReference: typeof ARBEITNOW_OFFICIAL_REFERENCES.api;
    termsReference: typeof ARBEITNOW_OFFICIAL_REFERENCES.terms;
    connectorModified: false;
    paginationModified: false;
    commercialTermsModified: false;
    notificationBehaviorModified: false;
  };
  generatedAt: string;
  snapshotAt: string;
  frozenWindow: {
    windowStart: string;
    windowEnd: string;
    timezone: "UTC";
    boundary: "inclusive";
    membershipField: "fetched_at";
    effectiveFreshAsOf: string;
  };
  readOnly: {
    readOnly: true;
    databaseWrites: 0;
    connectorFetches: 0;
    liveGeminiCalls: 0;
  };
  query: ArbeitnowEvaluationQueryMetadata;
  assumptions: readonly string[];
  slugs: ArbeitnowSlugSummary;
  enumeration: ArbeitnowEnumerationSummary;
  effectiveFresh: {
    settingsJobAgeDays: number;
    count: number;
    byDateBasis: {
      date_unknown: number;
      posted_at: number;
      fetched_at_fallback: number;
    };
  };
  evidence: ArbeitnowEvidenceSection;
  regions: {
    fetched: ArbeitnowRegionBreakdown;
    effectiveFresh: ArbeitnowRegionBreakdown;
  };
  profiles: ArbeitnowProfileEvaluation[];
  distinctCounts: ArbeitnowDistinctCounts;
  duplicates: ArbeitnowDuplicateSection;
  audit: ArbeitnowAuditSection;
  fractions: Record<string, ArbeitnowFractionEntry>;
  decisionSummary: ArbeitnowDecisionSummary;
  studentEvidenceProvenance: {
    studentEmploymentEvidence: "raw_jobs.employment_types";
    studentConfidenceEvidence: "employment-evidence.classifyStoredEmploymentEvidence";
  };
}

export interface LoadedArbeitnowEvaluationData {
  jobs: ArbeitnowEvaluationJob[];
  comparisonJobs: ArbeitnowComparisonJob[];
  query: ArbeitnowEvaluationQueryMetadata;
  geminiDecisions: GeminiReportInput;
  error: string | null;
}
