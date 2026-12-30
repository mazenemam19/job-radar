import type { SourceFetchAttemptRecord } from "../cron/source-fetch-attempt-types";
import { emptyShadowScheduleState } from "../source-schedule-classification";
import type { SourceScheduleStateInput } from "../source-schedule-policy-types";
import type { ATSCompanyRow, JobMode } from "../types";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
export const NOW = "2026-12-30T12:00:00.000Z";
export const NOW_MS = Date.parse(NOW);

export function shadowCompany(id: string, overrides: Partial<ATSCompanyRow> = {}): ATSCompanyRow {
  return {
    id,
    name: `Company ${id}`,
    ats: "greenhouse",
    slug: `slug-${id}`,
    country: "DE",
    country_flag: "DE",
    city: "Berlin",
    pipeline_local: false,
    pipeline_global: true,
    is_active: true,
    is_featured: false,
    created_at: "2025-01-01T00:00:00.000Z",
    updated_at: "2025-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function shadowState(
  companyId: string,
  overrides: Partial<SourceScheduleStateInput> = {},
  mode: JobMode = "global",
): SourceScheduleStateInput {
  return { ...emptyShadowScheduleState(companyId, mode), ...overrides };
}

export function dueAtMinutesAgo(minutes: number, baseMs = NOW_MS): string {
  return new Date(baseMs - minutes * 60_000).toISOString();
}

export interface ShadowAttemptOverrides extends Partial<SourceFetchAttemptRecord> {
  runId: string;
  companyId: string;
  selectedAt: string;
}

export function shadowAttempt(overrides: ShadowAttemptOverrides): SourceFetchAttemptRecord {
  const { runId, companyId, selectedAt, ...rest } = overrides;
  return {
    runId,
    companyId,
    selectedAt,
    trigger: "manual",
    companyName: `Company ${companyId}`,
    atsType: "greenhouse",
    slug: `slug-${companyId}`,
    mode: "global",
    state: "succeeded",
    startedAt: selectedAt,
    completedAt: selectedAt,
    durationMs: 100,
    errorClass: null,
    errorMessage: null,
    cooldownBlocked: false,
    budgetExceeded: false,
    providerRawCount: 0,
    normalizedCount: 0,
    validEmptyCount: 0,
    requestAttempts: 1,
    initialRequestCount: 1,
    retryCount: 0,
    retryAfter429Count: 0,
    listRequestCount: 1,
    pageRequestCount: 0,
    detailRequestCount: 0,
    cacheHitDetailCount: 0,
    requestDurationMs: 10,
    statusClassCounts: {
      "2xx": 1,
      "3xx": 0,
      "4xx": 0,
      "5xx": 0,
      "429": 0,
      network: 0,
      aborted: 0,
    },
    persistedCount: 0,
    upsertFailureCount: 0,
    lineageEnabled: true,
    newCount: 0,
    changedCount: 0,
    unchangedCount: 0,
    newDeCount: 0,
    newStudentCount: 0,
    newDeStudentCount: 0,
    partialPersist: false,
    newJobIds: [],
    unpersistedJobIds: [],
    ...rest,
  };
}

export function coreState(
  companyId: string,
  dueMinutesAgo: number,
  overrides: Partial<SourceScheduleStateInput> = {},
  mode: JobMode = "global",
): SourceScheduleStateInput {
  return shadowState(
    companyId,
    {
      nextEligibleAt: dueAtMinutesAgo(dueMinutesAgo),
      dueClass: "due",
      cadenceClass: "focus",
      ...overrides,
    },
    mode,
  );
}
