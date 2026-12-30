import type { SourceFetchAttemptState } from "./cron/source-fetch-attempt-types";
import type { ATSType, JobMode } from "./types";

export const SHADOW_SCHEDULE_POLICY_VERSION = "shadow-hybrid-v1" as const;
export const SHADOW_SCHEDULE_TOTAL_SLOTS_PER_RUN = 40;
export const SHADOW_SCHEDULE_CORE_SLOTS_PER_RUN = 32;
export const SHADOW_SCHEDULE_BACKGROUND_SLOTS_PER_RUN = 8;
export const SHADOW_SCHEDULE_CORE_SLOTS_PER_DAY = 64;
export const SHADOW_SCHEDULE_RUNS_PER_DAY = 2;
export const SHADOW_SCHEDULE_FOCUS_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const SHADOW_SCHEDULE_WATCH_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SHADOW_SCHEDULE_ROLLING_WINDOW_SAMPLES = 20;
export const SHADOW_SCHEDULE_LOW_RELEVANCE_SAMPLE_THRESHOLD = 3;
export const SHADOW_SCHEDULE_HARD_FAILURE_REVIEW_THRESHOLD = 2;
export const SHADOW_SCHEDULE_TRANSIENT_BACKOFF_BASE_MS = 30 * 60 * 1000;
export const SHADOW_SCHEDULE_TRANSIENT_BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;
export const SHADOW_SCHEDULE_STAGGER_MAX_MS = 15 * 60 * 1000;
export const SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS = 7;
export const SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS = 1;
export const SHADOW_SCHEDULE_SHADOW_ENABLED_ENV = "SOURCE_SCHEDULE_SHADOW_ENABLED";

export const SHADOW_SCHEDULE_SELECTION_DEFINITION =
  "Shadow-only hybrid policy fixture: 32 core slots plus 8 reserved background exploration slots per run (40 total), with 12-hour focus and 24-hour watch targets and a nominal core capacity of 64 slots/day (two runs/day). Core demand never consumes the reserved eight background slots; unused core slots spill to background exploration. Background ordering is never-attempted first (FIFO by catalog created_at then stable task key), then eligibility, fairness cycle key and stable task key. Ranking uses next_eligible_at and rolling persisted-new yield per valid attempt and request only, never response totals or employer headquarters.";

export interface ShadowSchedulePolicyConfig {
  version: string;
  totalSlotsPerRun: number;
  coreSlotsPerRun: number;
  backgroundSlotsPerRun: number;
  coreSlotsPerDay: number;
  runsPerDay: number;
  focusIntervalMs: number;
  watchIntervalMs: number;
  rollingWindowSamples: number;
  lowRelevanceSampleThreshold: number;
  hardFailureReviewThreshold: number;
  transientBackoffBaseMs: number;
  transientBackoffMaxMs: number;
  staggerMaxMs: number;
}

export const SHADOW_SCHEDULE_POLICY_FIXTURE: ShadowSchedulePolicyConfig = {
  version: SHADOW_SCHEDULE_POLICY_VERSION,
  totalSlotsPerRun: SHADOW_SCHEDULE_TOTAL_SLOTS_PER_RUN,
  coreSlotsPerRun: SHADOW_SCHEDULE_CORE_SLOTS_PER_RUN,
  backgroundSlotsPerRun: SHADOW_SCHEDULE_BACKGROUND_SLOTS_PER_RUN,
  coreSlotsPerDay: SHADOW_SCHEDULE_CORE_SLOTS_PER_DAY,
  runsPerDay: SHADOW_SCHEDULE_RUNS_PER_DAY,
  focusIntervalMs: SHADOW_SCHEDULE_FOCUS_INTERVAL_MS,
  watchIntervalMs: SHADOW_SCHEDULE_WATCH_INTERVAL_MS,
  rollingWindowSamples: SHADOW_SCHEDULE_ROLLING_WINDOW_SAMPLES,
  lowRelevanceSampleThreshold: SHADOW_SCHEDULE_LOW_RELEVANCE_SAMPLE_THRESHOLD,
  hardFailureReviewThreshold: SHADOW_SCHEDULE_HARD_FAILURE_REVIEW_THRESHOLD,
  transientBackoffBaseMs: SHADOW_SCHEDULE_TRANSIENT_BACKOFF_BASE_MS,
  transientBackoffMaxMs: SHADOW_SCHEDULE_TRANSIENT_BACKOFF_MAX_MS,
  staggerMaxMs: SHADOW_SCHEDULE_STAGGER_MAX_MS,
};

export type ShadowScheduleLane = "core" | "background";
export type ShadowScheduleCadenceClass = "focus" | "watch" | "background";
export type ShadowScheduleDueClass =
  | "due"
  | "not_due"
  | "deferred"
  | "paused"
  | "manual_override"
  | "unknown";
export type ShadowScheduleReviewState = "unreviewed" | "watch" | "needs_review" | "reviewed";
export type ShadowScheduleManualOverrideKind = "force_due" | "defer" | "pause" | "clear";
export type ShadowScheduleHealthState =
  | "healthy"
  | "valid-empty"
  | "transient-failure"
  | "hard-failure"
  | "persistence-failure"
  | "never-attempted";
export type ShadowScheduleOutcomeClass =
  | "succeeded"
  | "valid-empty"
  | "transient-failure"
  | "hard-failure"
  | "persistence-failure"
  | "not-started";

export interface SourceScheduleStateInput {
  companyId: string;
  mode: JobMode;
  nextEligibleAt: string | null;
  dueClass: ShadowScheduleDueClass;
  manualOverrideKind: ShadowScheduleManualOverrideKind | null;
  manualOverrideUntil: string | null;
  manualOverrideReason: string | null;
  manualOverrideSetAt: string | null;
  lastSelectedAt: string | null;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastSuccessAt: string | null;
  transientFailureCount: number;
  hardFailureCount: number;
  lowRelevanceCount: number;
  reviewState: ShadowScheduleReviewState;
  reviewUpdatedAt: string | null;
  fairnessCycleKey: string | null;
  scheduleScore: number | null;
  cadenceClass: string | null;
  priorityClass: string | null;
  pausedUntil: string | null;
}

export interface ShadowRollingYield {
  window_sample_count: number;
  persisted_new_count: number;
  request_count: number;
  persisted_new_per_attempt: number;
  persisted_new_per_request: number;
  basis: "persisted_new_per_valid_attempt_and_request";
  excluded_fields: string[];
}

export interface ShadowScheduleClassification {
  task_key: string;
  company_id: string;
  company_name: string;
  ats_type: ATSType;
  mode: JobMode;
  created_at: string;
  lane: ShadowScheduleLane;
  cadence_class: ShadowScheduleCadenceClass;
  priority_class: string | null;
  pinned: boolean;
  due: boolean;
  due_at: string | null;
  lateness_ms: number;
  never_attempted: boolean;
  health_state: ShadowScheduleHealthState;
  valid_empty: boolean;
  low_relevance: boolean;
  low_relevance_count: number;
  persistence_failure: boolean;
  transient_failure: boolean;
  hard_failure: boolean;
  paused: boolean;
  review_hold: boolean;
  review_state: ShadowScheduleReviewState;
  last_attempt_state: SourceFetchAttemptState | null;
  last_error_class: string | null;
  yield: ShadowRollingYield;
}

export interface ShadowScheduleSelectedTask {
  task_key: string;
  company_id: string;
  mode: JobMode;
  lane: ShadowScheduleLane;
  slot: "core" | "background_reserved" | "background_spill";
  reason: "core_due" | "core_pinned" | "background_never_attempted" | "background_cycle";
  due_at: string | null;
  lateness_ms: number;
  pinned: boolean;
  yield: ShadowRollingYield;
}

export interface ShadowScheduleDeferredTask {
  task_key: string;
  company_id: string;
  mode: JobMode;
  due_at: string | null;
  lateness_ms: number;
  pinned: boolean;
  yield: ShadowRollingYield;
}

export interface ShadowScheduleDemand {
  total_active_tasks: number;
  due_core_count: number;
  due_background_count: number;
  pinned_core_due_count: number;
  core_selected_count: number;
  background_selected_count: number;
  background_reserved_slots_used: number;
  background_spill_slots_used: number;
  unused_total_slots: number;
  core_deferred_count: number;
  max_due_lateness_ms: number;
  capacity_infeasible: boolean;
  capacity_infeasible_reasons: string[];
  total_slots_per_run: number;
  core_slots_per_run: number;
  background_slots_per_run: number;
  core_slots_per_day: number;
  runs_per_day: number;
}

export interface ShadowScheduleSelection extends ShadowScheduleDemand {
  policy_version: string;
  shadow_only: true;
  read_only: true;
  generated_at: string;
  policy: ShadowSchedulePolicyConfig;
  core_selected: ShadowScheduleSelectedTask[];
  background_selected: ShadowScheduleSelectedTask[];
  selected_task_keys: string[];
  deferred_core: ShadowScheduleDeferredTask[];
  classifications: ShadowScheduleClassification[];
}

export interface ShadowPolicyOutcomeResult {
  task_key: string;
  outcome_class: ShadowScheduleOutcomeClass;
  changed: boolean;
  skip_reason: string | null;
  state: SourceScheduleStateInput;
  demoted: boolean;
  review_entered: boolean;
  backoff_ms: number;
  next_eligible_at: string | null;
}
