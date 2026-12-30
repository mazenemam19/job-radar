import type { AtsRequestTelemetrySummary } from "../sources/ats/request-telemetry";
import type { CronRunTrigger } from "@/types";
import type { ATSType, JobMode, RawJob } from "../types";

export type { CronRunTrigger } from "@/types";

export type SourceFetchAttemptState =
  | "selected"
  | "skipped"
  | "succeeded"
  | "empty"
  | "failed"
  | "persist-failed";

const SOURCE_FETCH_TELEMETRY_ENV_FLAG = "SOURCE_FETCH_TELEMETRY_ENABLED";
const TELEMETRY_DISABLED_VALUES = new Set(["0", "false", "off", "no"]);

export function isSourceFetchTelemetryEnabled(
  value: string | undefined = process.env[SOURCE_FETCH_TELEMETRY_ENV_FLAG],
): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return true;
  return !TELEMETRY_DISABLED_VALUES.has(normalized);
}

export interface SourceFetchAttemptDraft {
  runId: string;
  trigger: CronRunTrigger;
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  mode: JobMode;
  selectedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  state: SourceFetchAttemptState;
  durationMs: number | null;
  errorClass: string | null;
  errorMessage: string | null;
  cooldownBlocked: boolean;
  budgetExceeded: boolean;
  providerRawCount: number;
  normalizedCount: number;
  validEmptyCount: number;
  requestTelemetry: AtsRequestTelemetrySummary;
  jobs: RawJob[];
}

export interface SourceFetchAttemptRecord {
  runId: string;
  trigger: CronRunTrigger;
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  mode: JobMode;
  state: SourceFetchAttemptState;
  selectedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  errorClass: string | null;
  errorMessage: string | null;
  cooldownBlocked: boolean;
  budgetExceeded: boolean;
  providerRawCount: number;
  normalizedCount: number;
  validEmptyCount: number;
  requestAttempts: number;
  initialRequestCount: number;
  retryCount: number;
  retryAfter429Count: number;
  listRequestCount: number;
  pageRequestCount: number;
  detailRequestCount: number;
  cacheHitDetailCount: number;
  requestDurationMs: number;
  statusClassCounts: AtsRequestTelemetrySummary["statusClassCounts"];
  persistedCount: number;
  upsertFailureCount: number;
  lineageEnabled: boolean;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  newDeCount: number;
  newStudentCount: number;
  newDeStudentCount: number;
  partialPersist: boolean;
  newJobIds: string[];
  unpersistedJobIds: string[];
}

export function sourceFetchAttemptTaskKey(companyId: string, mode: JobMode): string {
  return `${companyId}:${mode}`;
}

export interface SourceFetchAttemptTaskInput {
  runId: string;
  trigger: CronRunTrigger;
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  mode: JobMode;
  selectedAt: string;
}
