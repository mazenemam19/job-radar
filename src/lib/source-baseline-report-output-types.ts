import {
  SOURCE_BASELINE_OUTPUT_VERSION,
  SOURCE_BASELINE_REPORT_VERSION,
  type SourceBaselineAttemptTotals,
  type SourceBaselineCohorts,
  type SourceBaselineFirstSeenLatency,
  type SourceBaselineSourceRow,
} from "./source-baseline-report-types";
import type { ATSType, JobMode } from "./types";

export interface SourceBaselineRotationPerSource {
  key: string;
  companyId: string;
  mode: JobMode;
  selectedCount: number;
  startedCount: number;
  succeededCount: number;
  emptyCount: number;
  failedCount: number;
  persistFailedCount: number;
  skippedCount: number;
}

export interface SourceBaselineRotation {
  rotationIndex: number;
  runIds: string[];
  firstAttemptAt: string;
  lastAttemptAt: string;
  complete: boolean;
  canonicalTaskCount: number;
  selectedTaskCount: number;
  startedTaskCount: number;
  uncoveredStartedTaskKeys: string[];
  perSource: SourceBaselineRotationPerSource[];
}

export interface SourceBaselineRotationCoverage {
  available: boolean;
  reason: string | null;
  definition: string;
  canonicalTaskCount: number;
  rotationCount: number;
  completeRotationCount: number;
  orphanTaskKeys: string[];
  rotations: SourceBaselineRotation[];
}

export interface SourceBaselineNewSourceEntry {
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  createdAt: string;
  modes: JobMode[];
  attemptCount: number;
  requestAttempts: number;
  confirmedNewCount: number;
  confirmedNewDeCount: number;
  confirmedNewStudentCount: number;
  confirmedNewDeStudentCount: number;
}

export interface SourceBaselineNewSourceCohort {
  available: boolean;
  reason: string | null;
  definition: string;
  catalogCreatedInWindowCount: number;
  entries: SourceBaselineNewSourceEntry[];
}

export interface SourceBaselineBackgroundModeBreakdown {
  confirmedNewCount: number;
  deCount: number;
  studentCount: number;
  deStudentCount: number;
}

export interface SourceBaselineBackgroundSourceBreakdown extends SourceBaselineBackgroundModeBreakdown {
  key: string;
  companyId: string;
  mode: JobMode;
}

export interface SourceBaselineBackgroundRelevantDiscoveries {
  definition: string;
  confirmedNewCount: number;
  deCount: number;
  studentCount: number;
  deStudentCount: number;
  outsideDeStudentCount: number;
  byMode: Record<JobMode, SourceBaselineBackgroundModeBreakdown>;
  bySource: SourceBaselineBackgroundSourceBreakdown[];
}

export interface SourceBaselineEvidenceGate {
  requiredWindowDays: number;
  requiredCompleteRotations: number;
  attemptCountInWindow: number;
  windowDays: number;
  completeRotationCount: number;
  windowSatisfied: boolean;
  rotationsSatisfied: boolean;
  met: boolean;
  reasons: string[];
}

export interface SourceBaselineFrozenQuery {
  id: "attempts" | "postings" | "catalog";
  table: string;
  operation: "select";
  readOnly: true;
  select: string[];
  filters: Record<string, string>;
  order: string[];
  sql: string;
}

export interface SourceBaselineQueryMetadata {
  version: string;
  windowStart: string;
  windowEnd: string;
  queries: {
    attempts: SourceBaselineFrozenQuery;
    postings: SourceBaselineFrozenQuery;
    catalog: SourceBaselineFrozenQuery;
  };
}

export interface SourceBaselineSnapshotMetadata {
  inputsDigest: string;
  digestScope: string;
  immutableFields: string[];
  mutableFields: string[];
  reproducibilityNote: string;
}

export interface SourceBaselineReport {
  reportVersion: typeof SOURCE_BASELINE_REPORT_VERSION;
  outputVersion: typeof SOURCE_BASELINE_OUTPUT_VERSION;
  generatedAt: string;
  readOnly: true;
  snapshot: SourceBaselineSnapshotMetadata;
  window: {
    start: string;
    end: string;
    durationMs: number;
    durationDays: number;
    utcNormalized: true;
  };
  definitions: {
    legacyExclusion: string;
    rotationSemantics: string;
    facets: string;
    historicalSnapshotContext: string;
  };
  queries: SourceBaselineQueryMetadata;
  totals: SourceBaselineAttemptTotals;
  sources: SourceBaselineSourceRow[];
  firstSeenLatency: SourceBaselineFirstSeenLatency;
  cohorts: SourceBaselineCohorts;
  rotationCoverage: SourceBaselineRotationCoverage;
  newSourceCohort: SourceBaselineNewSourceCohort;
  backgroundRelevantDiscoveries: SourceBaselineBackgroundRelevantDiscoveries;
  evidenceGate: SourceBaselineEvidenceGate;
  insights: string[];
}
