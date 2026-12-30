import {
  sourceFetchAttemptTaskKey,
  type SourceFetchAttemptRecord,
  type SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";
import {
  SOURCE_YIELD_WINDOW_DAYS,
  type SourceFetchTelemetryReport,
  type SourceFetchTelemetryReportInput,
  type SourcePostedToFirstSeenLatency,
  type SourceTaskDurationSummary,
  type SourceTaskLastAttempt,
  type SourceTaskYieldReport,
  type SourceYieldPostingFact,
  type SourceYieldTotals,
  type SourceYieldWindowDays,
  type SourceYieldWindowSummary,
} from "./source-fetch-telemetry-report-types";

const DAY_MS = 86_400_000;

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function emptyTotals(): SourceYieldTotals {
  return {
    attempts: 0,
    skippedAttempts: 0,
    succeededAttempts: 0,
    emptyAttempts: 0,
    failedAttempts: 0,
    persistFailedAttempts: 0,
    requestAttempts: 0,
    listRequestCount: 0,
    pageRequestCount: 0,
    detailRequestCount: 0,
    cacheHitDetailCount: 0,
    persistedCount: 0,
    upsertFailureCount: 0,
    newCount: 0,
    changedCount: 0,
    unchangedCount: 0,
    newDeCount: 0,
    newStudentCount: 0,
    newDeStudentCount: 0,
    newPerAttempt: 0,
    newDePerAttempt: 0,
    newStudentPerAttempt: 0,
    newDeStudentPerAttempt: 0,
    newPerRequest: 0,
    newDePerRequest: 0,
    newStudentPerRequest: 0,
    newDeStudentPerRequest: 0,
  };
}

function addStateCount(totals: SourceYieldTotals, state: SourceFetchAttemptState): void {
  if (state === "skipped") totals.skippedAttempts += 1;
  else if (state === "succeeded") totals.succeededAttempts += 1;
  else if (state === "empty") totals.emptyAttempts += 1;
  else if (state === "failed") totals.failedAttempts += 1;
  else if (state === "persist-failed") totals.persistFailedAttempts += 1;
}

function addAttempt(totals: SourceYieldTotals, attempt: SourceFetchAttemptRecord): void {
  totals.attempts += 1;
  addStateCount(totals, attempt.state);
  totals.requestAttempts += attempt.requestAttempts;
  totals.listRequestCount += attempt.listRequestCount;
  totals.pageRequestCount += attempt.pageRequestCount;
  totals.detailRequestCount += attempt.detailRequestCount;
  totals.cacheHitDetailCount += attempt.cacheHitDetailCount;
  totals.persistedCount += attempt.persistedCount;
  totals.upsertFailureCount += attempt.upsertFailureCount;
  totals.newCount += attempt.newCount;
  totals.changedCount += attempt.changedCount;
  totals.unchangedCount += attempt.unchangedCount;
  totals.newDeCount += attempt.newDeCount;
  totals.newStudentCount += attempt.newStudentCount;
  totals.newDeStudentCount += attempt.newDeStudentCount;
}

function finishTotals(totals: SourceYieldTotals): SourceYieldTotals {
  return {
    ...totals,
    newPerAttempt: ratio(totals.newCount, totals.attempts),
    newDePerAttempt: ratio(totals.newDeCount, totals.attempts),
    newStudentPerAttempt: ratio(totals.newStudentCount, totals.attempts),
    newDeStudentPerAttempt: ratio(totals.newDeStudentCount, totals.attempts),
    newPerRequest: ratio(totals.newCount, totals.requestAttempts),
    newDePerRequest: ratio(totals.newDeCount, totals.requestAttempts),
    newStudentPerRequest: ratio(totals.newStudentCount, totals.requestAttempts),
    newDeStudentPerRequest: ratio(totals.newDeStudentCount, totals.requestAttempts),
  };
}

function selectedAtMs(attempt: SourceFetchAttemptRecord): number {
  return Date.parse(attempt.selectedAt);
}

function inSnapshot(attempt: SourceFetchAttemptRecord, snapshotMs: number): boolean {
  const ms = selectedAtMs(attempt);
  return !Number.isNaN(ms) && ms <= snapshotMs;
}

function compareAttempts(left: SourceFetchAttemptRecord, right: SourceFetchAttemptRecord): number {
  const diff = selectedAtMs(left) - selectedAtMs(right);
  return diff !== 0 ? diff : left.runId.localeCompare(right.runId);
}

function buildWindowSummary(
  attempts: SourceFetchAttemptRecord[],
  days: SourceYieldWindowDays,
  snapshotMs: number,
): SourceYieldWindowSummary {
  const cutoffMs = snapshotMs - days * DAY_MS;
  const totals = emptyTotals();
  for (const attempt of attempts) {
    if (selectedAtMs(attempt) >= cutoffMs) addAttempt(totals, attempt);
  }
  return {
    days,
    windowStart: new Date(cutoffMs).toISOString(),
    totals: finishTotals(totals),
  };
}

function buildWindows(
  attempts: SourceFetchAttemptRecord[],
  snapshotMs: number,
): SourceYieldWindowSummary[] {
  return SOURCE_YIELD_WINDOW_DAYS.map((days) => buildWindowSummary(attempts, days, snapshotMs));
}

function countTrailingStreak(
  ordered: SourceFetchAttemptRecord[],
  matches: (state: SourceFetchAttemptState) => boolean,
): number {
  let streak = 0;
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    if (!matches(ordered[index].state)) break;
    streak += 1;
  }
  return streak;
}

function buildDurationSummary(ordered: SourceFetchAttemptRecord[]): SourceTaskDurationSummary {
  const started = ordered.filter(
    (attempt) => attempt.startedAt !== null && attempt.durationMs !== null,
  );
  if (started.length === 0) {
    return { lastStartedDurationMs: null, averageDurationMs: null, maxDurationMs: null };
  }
  const durations = started.map((attempt) => attempt.durationMs ?? 0);
  const sum = durations.reduce((total, value) => total + value, 0);
  return {
    lastStartedDurationMs: durations[durations.length - 1],
    averageDurationMs: sum / durations.length,
    maxDurationMs: Math.max(...durations),
  };
}

function emptyLatency(): SourcePostedToFirstSeenLatency {
  return {
    sampleCount: 0,
    excludedDateUnknownCount: 0,
    excludedMissingTimestampCount: 0,
    minMs: null,
    medianMs: null,
    maxMs: null,
    averageMs: null,
  };
}

function medianOf(samples: number[]): number {
  const sorted = [...samples].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

type LatencyResolution =
  | { kind: "date_unknown" }
  | { kind: "missing" }
  | { kind: "sample"; ms: number };

function resolveLatencySample(posting: SourceYieldPostingFact | undefined): LatencyResolution {
  if (posting?.dateUnknown) return { kind: "date_unknown" };
  const postedMs = posting?.postedAt ? Date.parse(posting.postedAt) : Number.NaN;
  const firstSeenMs = posting?.firstSeenAt ? Date.parse(posting.firstSeenAt) : Number.NaN;
  if (Number.isNaN(postedMs) || Number.isNaN(firstSeenMs)) return { kind: "missing" };
  return { kind: "sample", ms: Math.max(0, firstSeenMs - postedMs) };
}

function buildLatency(
  attempts: SourceFetchAttemptRecord[],
  postings: Map<string, SourceYieldPostingFact>,
): SourcePostedToFirstSeenLatency {
  const samples: number[] = [];
  const seenJobIds = new Set<string>();
  let excludedDateUnknownCount = 0;
  let excludedMissingTimestampCount = 0;

  for (const attempt of attempts) {
    for (const jobId of attempt.newJobIds) {
      if (seenJobIds.has(jobId)) continue;
      seenJobIds.add(jobId);
      const resolved = resolveLatencySample(postings.get(jobId));
      if (resolved.kind === "date_unknown") excludedDateUnknownCount += 1;
      else if (resolved.kind === "missing") excludedMissingTimestampCount += 1;
      else samples.push(resolved.ms);
    }
  }

  if (samples.length === 0) {
    return {
      ...emptyLatency(),
      excludedDateUnknownCount,
      excludedMissingTimestampCount,
    };
  }
  const sum = samples.reduce((total, value) => total + value, 0);
  return {
    sampleCount: samples.length,
    excludedDateUnknownCount,
    excludedMissingTimestampCount,
    minMs: Math.min(...samples),
    medianMs: medianOf(samples),
    maxMs: Math.max(...samples),
    averageMs: sum / samples.length,
  };
}

function buildLastAttempt(ordered: SourceFetchAttemptRecord[]): SourceTaskLastAttempt | null {
  const last = ordered[ordered.length - 1];
  if (!last) return null;
  return {
    runId: last.runId,
    selectedAt: last.selectedAt,
    completedAt: last.completedAt,
    state: last.state,
    errorClass: last.errorClass,
    durationMs: last.durationMs,
  };
}

function buildTaskReport(
  attempts: SourceFetchAttemptRecord[],
  snapshotMs: number,
  postings: Map<string, SourceYieldPostingFact>,
): SourceTaskYieldReport {
  const ordered = [...attempts].sort(compareAttempts);
  const last = ordered[ordered.length - 1];
  return {
    companyId: last.companyId,
    companyName: last.companyName,
    atsType: last.atsType,
    slug: last.slug,
    mode: last.mode,
    attemptCount: ordered.length,
    windows: buildWindows(ordered, snapshotMs),
    lastAttempt: buildLastAttempt(ordered),
    emptyStreak: countTrailingStreak(ordered, (state) => state === "empty"),
    errorStreak: countTrailingStreak(
      ordered,
      (state) => state === "failed" || state === "persist-failed",
    ),
    duration: buildDurationSummary(ordered),
    providerPostedToFirstSeenLatency: buildLatency(ordered, postings),
  };
}

function groupByTask(
  attempts: SourceFetchAttemptRecord[],
): Map<string, SourceFetchAttemptRecord[]> {
  const groups = new Map<string, SourceFetchAttemptRecord[]>();
  for (const attempt of attempts) {
    const key = sourceFetchAttemptTaskKey(attempt.companyId, attempt.mode);
    const existing = groups.get(key);
    if (existing) existing.push(attempt);
    else groups.set(key, [attempt]);
  }
  return groups;
}

export function buildSourceFetchTelemetryReport(
  input: SourceFetchTelemetryReportInput,
): SourceFetchTelemetryReport {
  const snapshotAt = input.snapshotAt ?? input.generatedAt;
  const snapshotMs = Date.parse(snapshotAt);
  if (Number.isNaN(snapshotMs)) {
    throw new Error("Source fetch telemetry report requires a valid snapshot timestamp");
  }
  const snapshotAttempts = input.attempts.filter((attempt) => inSnapshot(attempt, snapshotMs));
  const postings = new Map<string, SourceYieldPostingFact>(
    (input.postings ?? []).map((posting) => [posting.jobId, posting]),
  );
  const groups = groupByTask(snapshotAttempts);
  const taskKeys = [...groups.keys()].sort((left, right) => left.localeCompare(right));
  const tasks = taskKeys.map((key) =>
    buildTaskReport(groups.get(key) ?? [], snapshotMs, postings),
  );

  return {
    reportVersion: 1,
    generatedAt: input.generatedAt,
    snapshotAt,
    readOnly: true,
    windowsDays: SOURCE_YIELD_WINDOW_DAYS,
    tasks,
    summary: {
      taskCount: tasks.length,
      windows: buildWindows(snapshotAttempts, snapshotMs),
    },
  };
}
