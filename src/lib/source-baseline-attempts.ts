import type { SourceBaselineAttemptTotals } from "./source-baseline-report-types";
import type { AttemptNewResolution } from "./source-baseline-new-jobs";
import type {
  SourceFetchAttemptRecord,
  SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";
import type { JobMode } from "./types";

export interface AttemptEntry {
  attempt: SourceFetchAttemptRecord;
  resolution: AttemptNewResolution;
}

export interface AttemptAccumulator {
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
  persistedMinusRecordedOutcomesForLineageEnabled: number;
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function emptyStateCounts(): Record<SourceFetchAttemptState, number> {
  return { selected: 0, skipped: 0, succeeded: 0, empty: 0, failed: 0, "persist-failed": 0 };
}

function emptyModeCounts(): Record<JobMode, number> {
  return { local: 0, global: 0 };
}

export function emptyAccumulator(): AttemptAccumulator {
  return {
    attempts: 0,
    byState: emptyStateCounts(),
    byMode: emptyModeCounts(),
    requestAttempts: 0,
    initialRequestCount: 0,
    retryCount: 0,
    retryAfter429Count: 0,
    listRequestCount: 0,
    pageRequestCount: 0,
    detailRequestCount: 0,
    cacheHitDetailCount: 0,
    requestDurationMs: 0,
    providerRawCount: 0,
    normalizedCount: 0,
    persistedCount: 0,
    upsertFailureCount: 0,
    unpersistedJobIdCount: 0,
    partialPersistAttempts: 0,
    lineageEnabledAttempts: 0,
    lineageDisabledAttempts: 0,
    changedCount: 0,
    unchangedCount: 0,
    recordedNewCount: 0,
    recordedNewDeCount: 0,
    recordedNewStudentCount: 0,
    recordedNewDeStudentCount: 0,
    confirmedNewCount: 0,
    confirmedNewDeCount: 0,
    confirmedNewStudentCount: 0,
    confirmedNewDeStudentCount: 0,
    legacyExcludedNewJobIdCount: 0,
    unresolvedNewJobIdCount: 0,
    duplicateNewJobIdCount: 0,
    persistedMinusRecordedOutcomesForLineageEnabled: 0,
  };
}

export function addAttemptToAccumulator(
  accumulator: AttemptAccumulator,
  attempt: SourceFetchAttemptRecord,
  resolution: AttemptNewResolution,
): void {
  accumulator.attempts += 1;
  accumulator.byState[attempt.state] += 1;
  accumulator.byMode[attempt.mode] += 1;
  accumulator.requestAttempts += attempt.requestAttempts;
  accumulator.initialRequestCount += attempt.initialRequestCount;
  accumulator.retryCount += attempt.retryCount;
  accumulator.retryAfter429Count += attempt.retryAfter429Count;
  accumulator.listRequestCount += attempt.listRequestCount;
  accumulator.pageRequestCount += attempt.pageRequestCount;
  accumulator.detailRequestCount += attempt.detailRequestCount;
  accumulator.cacheHitDetailCount += attempt.cacheHitDetailCount;
  accumulator.requestDurationMs += attempt.requestDurationMs;
  accumulator.providerRawCount += attempt.providerRawCount;
  accumulator.normalizedCount += attempt.normalizedCount;
  accumulator.persistedCount += attempt.persistedCount;
  accumulator.upsertFailureCount += attempt.upsertFailureCount;
  accumulator.unpersistedJobIdCount += attempt.unpersistedJobIds.length;
  accumulator.changedCount += attempt.changedCount;
  accumulator.unchangedCount += attempt.unchangedCount;
  accumulator.recordedNewCount += attempt.newCount;
  accumulator.recordedNewDeCount += attempt.newDeCount;
  accumulator.recordedNewStudentCount += attempt.newStudentCount;
  accumulator.recordedNewDeStudentCount += attempt.newDeStudentCount;
  accumulator.confirmedNewCount += resolution.confirmedCount;
  accumulator.confirmedNewDeCount += resolution.confirmedDeCount;
  accumulator.confirmedNewStudentCount += resolution.confirmedStudentCount;
  accumulator.confirmedNewDeStudentCount += resolution.confirmedDeStudentCount;
  accumulator.legacyExcludedNewJobIdCount += resolution.legacyExcludedCount;
  accumulator.unresolvedNewJobIdCount += resolution.unresolvedCount;
  accumulator.duplicateNewJobIdCount += resolution.duplicateCount;
  if (attempt.partialPersist) accumulator.partialPersistAttempts += 1;
  if (attempt.lineageEnabled) {
    accumulator.lineageEnabledAttempts += 1;
    accumulator.persistedMinusRecordedOutcomesForLineageEnabled +=
      attempt.persistedCount - (attempt.newCount + attempt.changedCount + attempt.unchangedCount);
  } else {
    accumulator.lineageDisabledAttempts += 1;
  }
}

export function finishAccumulator(accumulator: AttemptAccumulator): SourceBaselineAttemptTotals {
  const attemptCount = accumulator.attempts;
  const requestCount = accumulator.requestAttempts;
  return {
    attempts: accumulator.attempts,
    byState: { ...accumulator.byState },
    byMode: { ...accumulator.byMode },
    requestAttempts: accumulator.requestAttempts,
    initialRequestCount: accumulator.initialRequestCount,
    retryCount: accumulator.retryCount,
    retryAfter429Count: accumulator.retryAfter429Count,
    listRequestCount: accumulator.listRequestCount,
    pageRequestCount: accumulator.pageRequestCount,
    detailRequestCount: accumulator.detailRequestCount,
    cacheHitDetailCount: accumulator.cacheHitDetailCount,
    requestDurationMs: accumulator.requestDurationMs,
    providerRawCount: accumulator.providerRawCount,
    normalizedCount: accumulator.normalizedCount,
    persistedCount: accumulator.persistedCount,
    upsertFailureCount: accumulator.upsertFailureCount,
    unpersistedJobIdCount: accumulator.unpersistedJobIdCount,
    partialPersistAttempts: accumulator.partialPersistAttempts,
    lineageEnabledAttempts: accumulator.lineageEnabledAttempts,
    lineageDisabledAttempts: accumulator.lineageDisabledAttempts,
    changedCount: accumulator.changedCount,
    unchangedCount: accumulator.unchangedCount,
    recordedNewCount: accumulator.recordedNewCount,
    recordedNewDeCount: accumulator.recordedNewDeCount,
    recordedNewStudentCount: accumulator.recordedNewStudentCount,
    recordedNewDeStudentCount: accumulator.recordedNewDeStudentCount,
    confirmedNewCount: accumulator.confirmedNewCount,
    confirmedNewDeCount: accumulator.confirmedNewDeCount,
    confirmedNewStudentCount: accumulator.confirmedNewStudentCount,
    confirmedNewDeStudentCount: accumulator.confirmedNewDeStudentCount,
    legacyExcludedNewJobIdCount: accumulator.legacyExcludedNewJobIdCount,
    unresolvedNewJobIdCount: accumulator.unresolvedNewJobIdCount,
    duplicateNewJobIdCount: accumulator.duplicateNewJobIdCount,
    newPerAttempt: ratio(accumulator.confirmedNewCount, attemptCount),
    newDePerAttempt: ratio(accumulator.confirmedNewDeCount, attemptCount),
    newStudentPerAttempt: ratio(accumulator.confirmedNewStudentCount, attemptCount),
    newDeStudentPerAttempt: ratio(accumulator.confirmedNewDeStudentCount, attemptCount),
    newPerRequest: ratio(accumulator.confirmedNewCount, requestCount),
    newDePerRequest: ratio(accumulator.confirmedNewDeCount, requestCount),
    newStudentPerRequest: ratio(accumulator.confirmedNewStudentCount, requestCount),
    newDeStudentPerRequest: ratio(accumulator.confirmedNewDeStudentCount, requestCount),
    reconciliation: {
      requestAttemptsMinusInitialAndRetry:
        accumulator.requestAttempts -
        (accumulator.initialRequestCount + accumulator.retryCount),
      requestAttemptsMinusKindCounts:
        accumulator.requestAttempts -
        (accumulator.listRequestCount +
          accumulator.pageRequestCount +
          accumulator.detailRequestCount),
      lineageEnabledAttempts: accumulator.lineageEnabledAttempts,
      lineageDisabledAttempts: accumulator.lineageDisabledAttempts,
      normalizedMinusPersistedMinusUpsertFailure:
        accumulator.normalizedCount -
        accumulator.persistedCount -
        accumulator.upsertFailureCount,
      persistedMinusRecordedOutcomesForLineageEnabled:
        accumulator.persistedMinusRecordedOutcomesForLineageEnabled,
      unpersistedIdCountMinusUpsertFailure:
        accumulator.unpersistedJobIdCount - accumulator.upsertFailureCount,
      partialPersistAttempts: accumulator.partialPersistAttempts,
      unpersistedJobIdCount: accumulator.unpersistedJobIdCount,
    },
  };
}

export function selectedAtMs(attempt: SourceFetchAttemptRecord): number {
  return Date.parse(attempt.selectedAt);
}

export function compareAttempts(
  left: SourceFetchAttemptRecord,
  right: SourceFetchAttemptRecord,
): number {
  const diff = selectedAtMs(left) - selectedAtMs(right);
  if (diff !== 0) return diff;
  if (left.runId !== right.runId) return left.runId < right.runId ? -1 : 1;
  if (left.companyId !== right.companyId) return left.companyId < right.companyId ? -1 : 1;
  if (left.mode === right.mode) return 0;
  return left.mode === "local" ? -1 : 1;
}

export function didStart(attempt: SourceFetchAttemptRecord): boolean {
  if (attempt.state === "skipped") return false;
  if (attempt.state === "selected") return attempt.startedAt !== null;
  return true;
}
