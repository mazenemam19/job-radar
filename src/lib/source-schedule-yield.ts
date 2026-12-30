import { didStart } from "./source-baseline-attempts";
import {
  sourceFetchAttemptTaskKey,
  type SourceFetchAttemptRecord,
  type SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";
import {
  SHADOW_SCHEDULE_ROLLING_WINDOW_SAMPLES,
  type ShadowRollingYield,
} from "./source-schedule-policy-types";

const TRANSIENT_ERROR_CLASSES = new Set([
  "network",
  "rate_limited",
  "aborted",
  "provider_error",
  "budget_exhausted",
]);

const EXCLUDED_RANKING_FIELDS = [
  "provider_raw_count",
  "normalized_count",
  "changed_count",
  "unchanged_count",
  "response_total",
  "employer_headquarters",
];

export function shadowTaskKey(companyId: string, mode: SourceFetchAttemptRecord["mode"]): string {
  return sourceFetchAttemptTaskKey(companyId, mode);
}

export function compareShadowAttempts(
  left: SourceFetchAttemptRecord,
  right: SourceFetchAttemptRecord,
): number {
  const leftMs = Date.parse(left.selectedAt);
  const rightMs = Date.parse(right.selectedAt);
  if (leftMs !== rightMs) return leftMs - rightMs;
  if (left.runId !== right.runId) return left.runId < right.runId ? -1 : 1;
  if (left.companyId !== right.companyId) return left.companyId < right.companyId ? -1 : 1;
  if (left.mode === right.mode) return 0;
  return left.mode === "local" ? -1 : 1;
}

export function groupShadowAttemptsByTask(
  attempts: readonly SourceFetchAttemptRecord[],
): Map<string, SourceFetchAttemptRecord[]> {
  const grouped = new Map<string, SourceFetchAttemptRecord[]>();
  for (const attempt of [...attempts].sort(compareShadowAttempts)) {
    const key = shadowTaskKey(attempt.companyId, attempt.mode);
    const existing = grouped.get(key);
    if (existing) existing.push(attempt);
    else grouped.set(key, [attempt]);
  }
  return grouped;
}

function isShadowValidCompletedAttempt(attempt: SourceFetchAttemptRecord): boolean {
  return (
    didStart(attempt) &&
    (attempt.state === "succeeded" || attempt.state === "empty") &&
    attempt.startedAt !== null
  );
}

export function isShadowTransientErrorClass(errorClass: string | null): boolean {
  return errorClass !== null && TRANSIENT_ERROR_CLASSES.has(errorClass);
}

export function computeShadowRollingYield(
  taskAttempts: readonly SourceFetchAttemptRecord[],
  windowSamples = SHADOW_SCHEDULE_ROLLING_WINDOW_SAMPLES,
): ShadowRollingYield {
  const validSamples = taskAttempts
    .filter(isShadowValidCompletedAttempt)
    .slice(-Math.max(1, windowSamples));
  let persistedNewCount = 0;
  let requestCount = 0;
  for (const attempt of validSamples) {
    persistedNewCount += Math.max(0, attempt.newCount);
    requestCount += Math.max(0, attempt.requestAttempts);
  }
  const sampleCount = validSamples.length;
  return {
    window_sample_count: sampleCount,
    persisted_new_count: persistedNewCount,
    request_count: requestCount,
    persisted_new_per_attempt: sampleCount > 0 ? persistedNewCount / sampleCount : 0,
    persisted_new_per_request: requestCount > 0 ? persistedNewCount / requestCount : 0,
    basis: "persisted_new_per_valid_attempt_and_request",
    excluded_fields: [...EXCLUDED_RANKING_FIELDS],
  };
}

export function trailingShadowZeroNewValidSamples(
  taskAttempts: readonly SourceFetchAttemptRecord[],
  windowSamples = SHADOW_SCHEDULE_ROLLING_WINDOW_SAMPLES,
): number {
  const recent = taskAttempts.slice(-Math.max(1, windowSamples));
  let trailing = 0;
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const attempt = recent[index];
    if (!isShadowValidCompletedAttempt(attempt)) break;
    if (attempt.newCount > 0) break;
    trailing += 1;
  }
  return trailing;
}

export function latestShadowStartedAttempt(
  taskAttempts: readonly SourceFetchAttemptRecord[],
): SourceFetchAttemptRecord | null {
  for (let index = taskAttempts.length - 1; index >= 0; index -= 1) {
    if (didStart(taskAttempts[index])) return taskAttempts[index];
  }
  return null;
}

export function classifyShadowAttemptOutcome(
  attempt: SourceFetchAttemptRecord,
):
  | "succeeded"
  | "valid-empty"
  | "transient-failure"
  | "hard-failure"
  | "persistence-failure"
  | "not-started" {
  if (attempt.state === "selected" || !didStart(attempt)) return "not-started";
  if (attempt.state === "empty") return "valid-empty";
  if (attempt.state === "succeeded") return "succeeded";
  if (attempt.state === "persist-failed") return "persistence-failure";
  if (attempt.state === "failed") {
    return isShadowTransientErrorClass(attempt.errorClass) ? "transient-failure" : "hard-failure";
  }
  return "not-started";
}

export function isShadowStateAttempted(
  stateLastStartedAt: string | null,
  taskAttempts: readonly SourceFetchAttemptRecord[],
): boolean {
  if (stateLastStartedAt) return true;
  return latestShadowStartedAttempt(taskAttempts) !== null;
}

export function latestShadowAttemptState(
  attempt: SourceFetchAttemptRecord | null,
): SourceFetchAttemptState | null {
  return attempt ? attempt.state : null;
}
