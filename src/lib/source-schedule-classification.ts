import type { SourceFetchAttemptRecord } from "./cron/source-fetch-attempt-types";
import {
  SHADOW_SCHEDULE_POLICY_FIXTURE,
  type ShadowScheduleCadenceClass,
  type ShadowScheduleClassification,
  type ShadowScheduleHealthState,
  type ShadowScheduleLane,
  type ShadowSchedulePolicyConfig,
  type SourceScheduleStateInput,
} from "./source-schedule-policy-types";
import type { ATSCompanyRow, JobMode } from "./types";
import {
  computeShadowRollingYield,
  isShadowStateAttempted,
  isShadowTransientErrorClass,
  latestShadowAttemptState,
  latestShadowStartedAttempt,
  shadowTaskKey,
  trailingShadowZeroNewValidSamples,
} from "./source-schedule-yield";

const FOCUS_OR_WATCH = new Set<string>(["focus", "watch", "background"]);

export function emptyShadowScheduleState(
  companyId: string,
  mode: JobMode,
): SourceScheduleStateInput {
  return {
    companyId,
    mode,
    nextEligibleAt: null,
    dueClass: "unknown",
    manualOverrideKind: null,
    manualOverrideUntil: null,
    manualOverrideReason: null,
    manualOverrideSetAt: null,
    lastSelectedAt: null,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastSuccessAt: null,
    transientFailureCount: 0,
    hardFailureCount: 0,
    lowRelevanceCount: 0,
    reviewState: "unreviewed",
    reviewUpdatedAt: null,
    fairnessCycleKey: null,
    scheduleScore: null,
    cadenceClass: null,
    priorityClass: null,
    pausedUntil: null,
  };
}

export function normalizeShadowScheduleState(
  companyId: string,
  mode: JobMode,
  state?: SourceScheduleStateInput | null,
): SourceScheduleStateInput {
  if (!state) return emptyShadowScheduleState(companyId, mode);
  return {
    ...state,
    companyId,
    mode,
    transientFailureCount: Math.max(0, state.transientFailureCount),
    hardFailureCount: Math.max(0, state.hardFailureCount),
    lowRelevanceCount: Math.max(0, state.lowRelevanceCount),
  };
}

export function parseShadowTimestampMs(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function shadowCadenceIntervalMs(
  cadence: ShadowScheduleCadenceClass,
  policy: ShadowSchedulePolicyConfig = SHADOW_SCHEDULE_POLICY_FIXTURE,
): number {
  return cadence === "focus" ? policy.focusIntervalMs : policy.watchIntervalMs;
}

function explicitShadowCadence(state: SourceScheduleStateInput): ShadowScheduleCadenceClass | null {
  return state.cadenceClass !== null && FOCUS_OR_WATCH.has(state.cadenceClass)
    ? (state.cadenceClass as ShadowScheduleCadenceClass)
    : null;
}

export function resolveShadowCadenceClass(
  state: SourceScheduleStateInput,
  neverAttempted: boolean,
  lowRelevanceCount: number,
  persistedNewCount: number,
  policy: ShadowSchedulePolicyConfig = SHADOW_SCHEDULE_POLICY_FIXTURE,
): ShadowScheduleCadenceClass {
  const explicit = explicitShadowCadence(state);
  if (state.priorityClass === "pinned") {
    return explicit === "focus" || explicit === "watch" ? explicit : "focus";
  }
  if (explicit === "background") return "background";
  if (lowRelevanceCount >= policy.lowRelevanceSampleThreshold) return "background";
  if (explicit !== null) return explicit;
  if (neverAttempted) return "watch";
  return persistedNewCount > 0 ? "focus" : "watch";
}

export function resolveShadowLane(
  state: SourceScheduleStateInput,
  cadence: ShadowScheduleCadenceClass,
  neverAttempted: boolean,
): ShadowScheduleLane {
  if (state.priorityClass === "pinned") return "core";
  if (cadence === "background") return "background";
  if (state.cadenceClass === "focus" || state.cadenceClass === "watch") return "core";
  if (neverAttempted) return "background";
  return "core";
}

function isOverrideActive(
  state: SourceScheduleStateInput,
  kind: SourceScheduleStateInput["manualOverrideKind"],
  nowMs: number,
): boolean {
  if (state.manualOverrideKind !== kind) return false;
  const untilMs = parseShadowTimestampMs(state.manualOverrideUntil);
  return untilMs === null || untilMs > nowMs;
}

export function isShadowPaused(state: SourceScheduleStateInput, nowMs: number): boolean {
  const pausedUntilMs = parseShadowTimestampMs(state.pausedUntil);
  if (pausedUntilMs !== null && pausedUntilMs > nowMs) return true;
  if (state.manualOverrideKind === "pause") {
    return isOverrideActive(state, "pause", nowMs);
  }
  return state.dueClass === "paused" && pausedUntilMs === null;
}

function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

function notDueResolution(
  dueAtMs: number | null,
  flags: { paused?: boolean; reviewHold?: boolean; forceDue?: boolean } = {},
) {
  return {
    due: false,
    due_at: isoOrNull(dueAtMs),
    lateness_ms: 0,
    paused: flags.paused ?? false,
    review_hold: flags.reviewHold ?? false,
    force_due: flags.forceDue ?? false,
  };
}

function isDueByNextEligible(
  state: SourceScheduleStateInput,
  nextMs: number | null,
  nowMs: number,
): boolean {
  if (nextMs !== null) return nextMs <= nowMs;
  return state.dueClass !== "not_due" && state.dueClass !== "paused";
}

export function resolveShadowDue(
  state: SourceScheduleStateInput,
  nowMs: number,
  pinned: boolean,
): {
  due: boolean;
  due_at: string | null;
  lateness_ms: number;
  paused: boolean;
  review_hold: boolean;
  force_due: boolean;
} {
  const nextMs = parseShadowTimestampMs(state.nextEligibleAt);
  if (isShadowPaused(state, nowMs)) {
    return notDueResolution(nextMs, { paused: true });
  }
  if (isOverrideActive(state, "defer", nowMs)) {
    return notDueResolution(parseShadowTimestampMs(state.manualOverrideUntil));
  }
  const forceDue = pinned || isOverrideActive(state, "force_due", nowMs);
  if (state.reviewState === "needs_review" && !forceDue) {
    return notDueResolution(nextMs, { reviewHold: true, forceDue });
  }
  const due = forceDue || isDueByNextEligible(state, nextMs, nowMs);
  if (!due) return notDueResolution(nextMs, { forceDue });
  const effectiveDueMs = nextMs !== null && nextMs <= nowMs ? nextMs : nowMs;
  return {
    due: true,
    due_at: new Date(effectiveDueMs).toISOString(),
    lateness_ms: Math.max(0, nowMs - effectiveDueMs),
    paused: false,
    review_hold: false,
    force_due: forceDue,
  };
}

function resolveHealthState(
  latestAttempt: SourceFetchAttemptRecord | null,
  neverAttempted: boolean,
): ShadowScheduleHealthState {
  if (neverAttempted) return "never-attempted";
  if (!latestAttempt) return "healthy";
  if (latestAttempt.state === "persist-failed") return "persistence-failure";
  if (latestAttempt.state === "empty") return "valid-empty";
  if (latestAttempt.state === "failed") {
    return isShadowTransientErrorClass(latestAttempt.errorClass)
      ? "transient-failure"
      : "hard-failure";
  }
  return "healthy";
}

export function classifyShadowScheduleTask(
  source: ATSCompanyRow,
  mode: JobMode,
  stateInput: SourceScheduleStateInput | null | undefined,
  taskAttempts: readonly SourceFetchAttemptRecord[],
  nowMs: number,
  policy: ShadowSchedulePolicyConfig = SHADOW_SCHEDULE_POLICY_FIXTURE,
): ShadowScheduleClassification {
  const state = normalizeShadowScheduleState(source.id, mode, stateInput);
  const latestAttempt = latestShadowStartedAttempt(taskAttempts);
  const neverAttempted = !isShadowStateAttempted(state.lastStartedAt, taskAttempts);
  const yieldSummary = computeShadowRollingYield(taskAttempts, policy.rollingWindowSamples);
  const trailingZero = trailingShadowZeroNewValidSamples(taskAttempts, policy.rollingWindowSamples);
  const lowRelevanceCount = Math.min(
    policy.rollingWindowSamples,
    Math.max(state.lowRelevanceCount, trailingZero),
  );
  const cadence = resolveShadowCadenceClass(
    state,
    neverAttempted,
    lowRelevanceCount,
    yieldSummary.persisted_new_count,
    policy,
  );
  const lane = resolveShadowLane(state, cadence, neverAttempted);
  const pinned = state.priorityClass === "pinned";
  const dueInfo = resolveShadowDue(state, nowMs, pinned);
  const lowRelevance = lowRelevanceCount >= policy.lowRelevanceSampleThreshold;
  return {
    task_key: shadowTaskKey(source.id, mode),
    company_id: source.id,
    company_name: source.name,
    ats_type: source.ats,
    mode,
    created_at: source.created_at,
    lane,
    cadence_class: cadence,
    priority_class: state.priorityClass,
    pinned,
    due: dueInfo.due,
    due_at: dueInfo.due_at,
    lateness_ms: dueInfo.lateness_ms,
    never_attempted: neverAttempted,
    health_state: resolveHealthState(latestAttempt, neverAttempted),
    valid_empty: latestAttempt?.state === "empty",
    low_relevance: lowRelevance,
    low_relevance_count: lowRelevanceCount,
    persistence_failure: latestAttempt?.state === "persist-failed",
    transient_failure:
      latestAttempt?.state === "failed" &&
      resolveHealthState(latestAttempt, false) === "transient-failure",
    hard_failure:
      latestAttempt?.state === "failed" &&
      resolveHealthState(latestAttempt, false) === "hard-failure",
    paused: dueInfo.paused,
    review_hold: dueInfo.review_hold,
    review_state: state.reviewState,
    last_attempt_state: latestShadowAttemptState(latestAttempt),
    last_error_class: latestAttempt?.errorClass ?? null,
    yield: yieldSummary,
  };
}
