import type { ATSType, JobMode } from "./types";
import type {
  SourceFetchAttemptRecord,
  SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";

export const SOURCE_YIELD_WINDOW_DAYS = [7, 28] as const;
export type SourceYieldWindowDays = (typeof SOURCE_YIELD_WINDOW_DAYS)[number];

export interface SourceYieldPostingFact {
  jobId: string;
  postedAt: string | null;
  firstSeenAt: string | null;
  dateUnknown: boolean;
}

export interface SourceYieldTotals {
  attempts: number;
  skippedAttempts: number;
  succeededAttempts: number;
  emptyAttempts: number;
  failedAttempts: number;
  persistFailedAttempts: number;
  requestAttempts: number;
  listRequestCount: number;
  pageRequestCount: number;
  detailRequestCount: number;
  cacheHitDetailCount: number;
  persistedCount: number;
  upsertFailureCount: number;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  newDeCount: number;
  newStudentCount: number;
  newDeStudentCount: number;
  newPerAttempt: number;
  newDePerAttempt: number;
  newStudentPerAttempt: number;
  newDeStudentPerAttempt: number;
  newPerRequest: number;
  newDePerRequest: number;
  newStudentPerRequest: number;
  newDeStudentPerRequest: number;
}

export interface SourceYieldWindowSummary {
  days: SourceYieldWindowDays;
  windowStart: string;
  totals: SourceYieldTotals;
}

export interface SourcePostedToFirstSeenLatency {
  sampleCount: number;
  excludedDateUnknownCount: number;
  excludedMissingTimestampCount: number;
  minMs: number | null;
  medianMs: number | null;
  maxMs: number | null;
  averageMs: number | null;
}

export interface SourceTaskLastAttempt {
  runId: string;
  selectedAt: string;
  completedAt: string | null;
  state: SourceFetchAttemptState;
  errorClass: string | null;
  durationMs: number | null;
}

export interface SourceTaskDurationSummary {
  lastStartedDurationMs: number | null;
  averageDurationMs: number | null;
  maxDurationMs: number | null;
}

export interface SourceTaskYieldReport {
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  mode: JobMode;
  attemptCount: number;
  windows: SourceYieldWindowSummary[];
  lastAttempt: SourceTaskLastAttempt | null;
  emptyStreak: number;
  errorStreak: number;
  duration: SourceTaskDurationSummary;
  providerPostedToFirstSeenLatency: SourcePostedToFirstSeenLatency;
}

export interface SourceFetchTelemetryReport {
  reportVersion: 1;
  generatedAt: string;
  snapshotAt: string;
  readOnly: true;
  windowsDays: readonly [7, 28];
  tasks: SourceTaskYieldReport[];
  summary: {
    taskCount: number;
    windows: SourceYieldWindowSummary[];
  };
}

export interface SourceFetchTelemetryReportInput {
  generatedAt: string;
  snapshotAt?: string;
  attempts: SourceFetchAttemptRecord[];
  postings?: SourceYieldPostingFact[];
}
