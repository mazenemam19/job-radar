import type { SourceFetchAttemptRecord } from "./cron/source-fetch-attempt-types";
import {
  normalizeShadowScheduleState,
  resolveShadowCadenceClass,
  shadowCadenceIntervalMs,
} from "./source-schedule-classification";
import {
  SHADOW_SCHEDULE_POLICY_FIXTURE,
  type ShadowPolicyOutcomeResult,
  type ShadowScheduleOutcomeClass,
  type ShadowSchedulePolicyConfig,
  type SourceScheduleStateInput,
} from "./source-schedule-policy-types";
import { computeStaggeredNextEligibleAt } from "./source-schedule-stagger";
import {
  classifyShadowAttemptOutcome,
  compareShadowAttempts,
  shadowTaskKey,
} from "./source-schedule-yield";
import type { JobMode } from "./types";

export interface ShadowPolicyOutcomeInput {
  companyId: string;
  mode: JobMode;
  previousState?: SourceScheduleStateInput | null;
  attempt: SourceFetchAttemptRecord;
  policy?: ShadowSchedulePolicyConfig;
}

export function nextFairnessCycleKey(current: string | null): string {
  if (!current) return "000001";
  const trimmed = current.trim();
  if (!/^\d+$/.test(trimmed)) return `${current}~`;
  const next = String(Number(trimmed) + 1);
  return next.padStart(Math.max(6, trimmed.length), "0");
}

function parseCompletionMs(attempt: SourceFetchAttemptRecord): number {
  const completed = attempt.completedAt ?? attempt.startedAt ?? attempt.selectedAt;
  const parsed = Date.parse(completed);
  return Number.isFinite(parsed) ? parsed : Date.parse(attempt.selectedAt);
}

function applyStartedTimes(
  state: SourceScheduleStateInput,
  attempt: SourceFetchAttemptRecord,
  completedMs: number,
): void {
  state.lastSelectedAt = attempt.selectedAt;
  state.lastStartedAt = attempt.startedAt ?? attempt.selectedAt;
  state.lastCompletedAt = attempt.completedAt ?? new Date(completedMs).toISOString();
  state.fairnessCycleKey = nextFairnessCycleKey(state.fairnessCycleKey);
}

function cadenceForState(
  state: SourceScheduleStateInput,
  policy: ShadowSchedulePolicyConfig,
): "focus" | "watch" | "background" {
  return resolveShadowCadenceClass(state, false, state.lowRelevanceCount, 0, policy);
}

function applyValidCompletedOutcome(
  state: SourceScheduleStateInput,
  attempt: SourceFetchAttemptRecord,
  completedMs: number,
  policy: ShadowSchedulePolicyConfig,
): { state: SourceScheduleStateInput; demoted: boolean } {
  applyStartedTimes(state, attempt, completedMs);
  const completedIso = state.lastCompletedAt ?? new Date(completedMs).toISOString();
  state.lastSuccessAt = completedIso;
  state.transientFailureCount = 0;
  state.hardFailureCount = 0;
  state.lowRelevanceCount = attempt.newCount > 0 ? 0 : Math.max(0, state.lowRelevanceCount) + 1;
  const demoted = state.lowRelevanceCount >= policy.lowRelevanceSampleThreshold;
  if (demoted) {
    state.cadenceClass = "background";
  } else if (attempt.newCount > 0) {
    state.cadenceClass =
      state.cadenceClass === "focus" || state.cadenceClass === "watch"
        ? state.cadenceClass
        : "focus";
  } else if (state.cadenceClass === null || state.cadenceClass === "background") {
    state.cadenceClass = "watch";
  }
  const cadence = cadenceForState(state, policy);
  state.nextEligibleAt = computeStaggeredNextEligibleAt(
    completedMs,
    shadowTaskKey(state.companyId, state.mode),
    shadowCadenceIntervalMs(cadence, policy),
    policy.staggerMaxMs,
  );
  state.dueClass = "not_due";
  return { state, demoted };
}

function applyPersistenceFailureOutcome(
  state: SourceScheduleStateInput,
  attempt: SourceFetchAttemptRecord,
  completedMs: number,
  policy: ShadowSchedulePolicyConfig,
): SourceScheduleStateInput {
  applyStartedTimes(state, attempt, completedMs);
  const cadence = cadenceForState(state, policy);
  state.nextEligibleAt = computeStaggeredNextEligibleAt(
    completedMs,
    shadowTaskKey(state.companyId, state.mode),
    shadowCadenceIntervalMs(cadence, policy),
    policy.staggerMaxMs,
  );
  state.dueClass = "not_due";
  return state;
}

function applyTransientFailureOutcome(
  state: SourceScheduleStateInput,
  attempt: SourceFetchAttemptRecord,
  completedMs: number,
  policy: ShadowSchedulePolicyConfig,
): { backoffMs: number } {
  applyStartedTimes(state, attempt, completedMs);
  state.transientFailureCount = Math.max(0, state.transientFailureCount) + 1;
  const exponent = Math.max(0, state.transientFailureCount - 1);
  const backoffMs = Math.min(
    policy.transientBackoffMaxMs,
    policy.transientBackoffBaseMs * 2 ** exponent,
  );
  state.nextEligibleAt = new Date(completedMs + backoffMs).toISOString();
  state.dueClass = "not_due";
  return { backoffMs };
}

function applyHardFailureOutcome(
  state: SourceScheduleStateInput,
  attempt: SourceFetchAttemptRecord,
  completedMs: number,
  policy: ShadowSchedulePolicyConfig,
): { reviewEntered: boolean } {
  applyStartedTimes(state, attempt, completedMs);
  state.hardFailureCount = Math.max(0, state.hardFailureCount) + 1;
  const reviewEntered = state.hardFailureCount >= policy.hardFailureReviewThreshold;
  if (reviewEntered) {
    state.reviewState = "needs_review";
    state.reviewUpdatedAt = state.lastCompletedAt ?? new Date(completedMs).toISOString();
  }
  const cadence = cadenceForState(state, policy);
  state.nextEligibleAt = computeStaggeredNextEligibleAt(
    completedMs,
    shadowTaskKey(state.companyId, state.mode),
    shadowCadenceIntervalMs(cadence, policy),
    policy.staggerMaxMs,
  );
  state.dueClass = "not_due";
  return { reviewEntered };
}

function outcomeForClass(
  outcomeClass: ShadowScheduleOutcomeClass,
): Pick<ShadowPolicyOutcomeResult, "demoted" | "review_entered" | "backoff_ms" | "changed"> {
  return {
    demoted: false,
    review_entered: false,
    backoff_ms: 0,
    changed: outcomeClass !== "not-started",
  };
}

export function applyShadowAttemptOutcome(
  input: ShadowPolicyOutcomeInput,
): ShadowPolicyOutcomeResult {
  const policy = input.policy ?? SHADOW_SCHEDULE_POLICY_FIXTURE;
  const state = normalizeShadowScheduleState(input.companyId, input.mode, input.previousState);
  const taskKey = shadowTaskKey(input.companyId, input.mode);
  const outcomeClass = classifyShadowAttemptOutcome(input.attempt);
  if (outcomeClass === "not-started") {
    return {
      task_key: taskKey,
      outcome_class: "not-started",
      changed: false,
      skip_reason:
        input.attempt.state === "skipped" ? "skipped_or_unstarted" : "unstarted_or_incomplete",
      state,
      demoted: false,
      review_entered: false,
      backoff_ms: 0,
      next_eligible_at: state.nextEligibleAt,
    };
  }
  const completedMs = parseCompletionMs(input.attempt);
  const flags = outcomeForClass(outcomeClass);
  if (outcomeClass === "succeeded" || outcomeClass === "valid-empty") {
    const valid = applyValidCompletedOutcome(state, input.attempt, completedMs, policy);
    return {
      task_key: taskKey,
      outcome_class: outcomeClass,
      changed: true,
      skip_reason: null,
      state: valid.state,
      demoted: valid.demoted,
      review_entered: false,
      backoff_ms: 0,
      next_eligible_at: valid.state.nextEligibleAt,
    };
  }
  if (outcomeClass === "persistence-failure") {
    applyPersistenceFailureOutcome(state, input.attempt, completedMs, policy);
    return {
      task_key: taskKey,
      outcome_class: outcomeClass,
      changed: true,
      skip_reason: null,
      state,
      demoted: false,
      review_entered: false,
      backoff_ms: 0,
      next_eligible_at: state.nextEligibleAt,
    };
  }
  if (outcomeClass === "transient-failure") {
    const transient = applyTransientFailureOutcome(state, input.attempt, completedMs, policy);
    return {
      task_key: taskKey,
      outcome_class: outcomeClass,
      changed: true,
      skip_reason: null,
      state,
      demoted: false,
      review_entered: false,
      backoff_ms: transient.backoffMs,
      next_eligible_at: state.nextEligibleAt,
    };
  }
  const hard = applyHardFailureOutcome(state, input.attempt, completedMs, policy);
  return {
    task_key: taskKey,
    outcome_class: outcomeClass,
    changed: flags.changed,
    skip_reason: null,
    state,
    demoted: false,
    review_entered: hard.reviewEntered,
    backoff_ms: 0,
    next_eligible_at: state.nextEligibleAt,
  };
}

export function applyShadowAttemptOutcomes(
  initialStates: readonly SourceScheduleStateInput[],
  attempts: readonly SourceFetchAttemptRecord[],
  policy: ShadowSchedulePolicyConfig = SHADOW_SCHEDULE_POLICY_FIXTURE,
): SourceScheduleStateInput[] {
  const byTask = new Map(
    initialStates.map((state) => [shadowTaskKey(state.companyId, state.mode), state]),
  );
  for (const attempt of [...attempts].sort(compareShadowAttempts)) {
    const key = shadowTaskKey(attempt.companyId, attempt.mode);
    const previous = byTask.get(key) ?? null;
    const result = applyShadowAttemptOutcome({
      companyId: attempt.companyId,
      mode: attempt.mode,
      previousState: previous,
      attempt,
      policy,
    });
    if (result.changed || previous) byTask.set(key, result.state);
  }
  return [...byTask.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, state]) => state);
}
