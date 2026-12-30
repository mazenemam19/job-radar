import type { SourceFetchAttemptRecord } from "./cron/source-fetch-attempt-types";
import { classifyShadowScheduleTask } from "./source-schedule-classification";
import {
  SHADOW_SCHEDULE_POLICY_FIXTURE,
  type ShadowScheduleClassification,
  type ShadowSchedulePolicyConfig,
  type ShadowScheduleSelectedTask,
  type ShadowScheduleSelection,
  type SourceScheduleStateInput,
} from "./source-schedule-policy-types";
import {
  buildShadowCatalogTasks,
  compareBackgroundCandidates,
  compareCoreCandidates,
  type ClassifiedCandidate,
  type ShadowCatalogTask,
} from "./source-schedule-selection-order";
import { applyShadowAttemptOutcomes } from "./source-schedule-transitions";
import { groupShadowAttemptsByTask, shadowTaskKey } from "./source-schedule-yield";
import type { ATSCompanyRow } from "./types";

export { buildShadowCatalogTasks };

export interface ShadowScheduleSelectionInput {
  companies: readonly ATSCompanyRow[];
  states?: readonly SourceScheduleStateInput[];
  attempts?: readonly SourceFetchAttemptRecord[];
  now: string;
  policy?: ShadowSchedulePolicyConfig;
}

function toSelectedTask(
  classification: ShadowScheduleClassification,
  lane: "core" | "background",
  slot: ShadowScheduleSelectedTask["slot"],
  reason: ShadowScheduleSelectedTask["reason"],
): ShadowScheduleSelectedTask {
  return {
    task_key: classification.task_key,
    company_id: classification.company_id,
    mode: classification.mode,
    lane,
    slot,
    reason,
    due_at: classification.due_at,
    lateness_ms: classification.lateness_ms,
    pinned: classification.pinned,
    yield: classification.yield,
  };
}

function toDeferredTask(classification: ShadowScheduleClassification) {
  return {
    task_key: classification.task_key,
    company_id: classification.company_id,
    mode: classification.mode,
    due_at: classification.due_at,
    lateness_ms: classification.lateness_ms,
    pinned: classification.pinned,
    yield: classification.yield,
  };
}

function capacityReasons(
  dueCoreCount: number,
  pinnedCoreDueCount: number,
  policy: ShadowSchedulePolicyConfig,
): string[] {
  const reasons: string[] = [];
  if (pinnedCoreDueCount > policy.coreSlotsPerRun) {
    reasons.push(
      `Explicit pins (${pinnedCoreDueCount}) exceed core slots per run (${policy.coreSlotsPerRun}).`,
    );
  }
  if (dueCoreCount > policy.coreSlotsPerDay) {
    reasons.push(
      `Due core demand (${dueCoreCount}) exceeds nominal daily core capacity (${policy.coreSlotsPerDay}).`,
    );
  }
  return reasons;
}

function resolveEffectiveState(
  taskKey: string,
  stateByTask: Map<string, SourceScheduleStateInput>,
  taskAttempts: SourceFetchAttemptRecord[],
  policy: ShadowSchedulePolicyConfig,
): SourceScheduleStateInput | null {
  const explicit = stateByTask.get(taskKey);
  if (explicit) return explicit;
  if (taskAttempts.length === 0) return null;
  return applyShadowAttemptOutcomes([], taskAttempts, policy)[0] ?? null;
}

function buildClassifiedCandidates(
  tasks: readonly ShadowCatalogTask[],
  stateByTask: Map<string, SourceScheduleStateInput>,
  attemptsByTask: Map<string, SourceFetchAttemptRecord[]>,
  nowMs: number,
  policy: ShadowSchedulePolicyConfig,
): ClassifiedCandidate[] {
  return tasks.map((task) => {
    const taskAttempts = attemptsByTask.get(task.task_key) ?? [];
    const state = resolveEffectiveState(task.task_key, stateByTask, taskAttempts, policy);
    const classification = classifyShadowScheduleTask(
      task.source,
      task.mode,
      state,
      taskAttempts,
      nowMs,
      policy,
    );
    return { classification, state };
  });
}

function buildCoreSelection(
  coreCandidates: ClassifiedCandidate[],
  policy: ShadowSchedulePolicyConfig,
) {
  const dueCore = [...coreCandidates].sort(compareCoreCandidates);
  const coreSelected = dueCore.slice(0, policy.coreSlotsPerRun);
  const deferredCore = dueCore.slice(policy.coreSlotsPerRun);
  const pinnedCoreDueCount = dueCore.filter((candidate) => candidate.classification.pinned).length;
  return {
    dueCore,
    coreSelected,
    deferredCore,
    pinnedCoreDueCount,
    reasons: capacityReasons(dueCore.length, pinnedCoreDueCount, policy),
  };
}

function buildBackgroundSelection(
  backgroundCandidates: ClassifiedCandidate[],
  coreSelectedCount: number,
  policy: ShadowSchedulePolicyConfig,
) {
  const unusedCoreSlots = Math.max(0, policy.coreSlotsPerRun - coreSelectedCount);
  const backgroundCap = Math.min(
    Math.max(0, policy.totalSlotsPerRun - coreSelectedCount),
    policy.backgroundSlotsPerRun + unusedCoreSlots,
  );
  const dueBackground = [...backgroundCandidates].sort(compareBackgroundCandidates);
  const selected = dueBackground.slice(0, backgroundCap);
  return {
    dueBackground,
    selected,
    reservedUsed: Math.min(selected.length, policy.backgroundSlotsPerRun),
    spillUsed: Math.max(0, selected.length - policy.backgroundSlotsPerRun),
  };
}

function toSelectedEntries(
  coreSelected: ClassifiedCandidate[],
  backgroundSelected: ClassifiedCandidate[],
  policy: ShadowSchedulePolicyConfig,
): { core: ShadowScheduleSelectedTask[]; background: ShadowScheduleSelectedTask[] } {
  const core = coreSelected.map(({ classification }) =>
    toSelectedTask(
      classification,
      "core",
      "core",
      classification.pinned ? "core_pinned" : "core_due",
    ),
  );
  const background = backgroundSelected.map(({ classification }, index) =>
    toSelectedTask(
      classification,
      "background",
      index < policy.backgroundSlotsPerRun ? "background_reserved" : "background_spill",
      classification.never_attempted ? "background_never_attempted" : "background_cycle",
    ),
  );
  return { core, background };
}

export function selectShadowSchedule(input: ShadowScheduleSelectionInput): ShadowScheduleSelection {
  const policy = input.policy ?? SHADOW_SCHEDULE_POLICY_FIXTURE;
  const nowMs = Date.parse(input.now);
  if (!Number.isFinite(nowMs)) {
    throw new Error("Shadow schedule selection requires a valid now timestamp");
  }
  const stateByTask = new Map(
    (input.states ?? []).map((state) => [shadowTaskKey(state.companyId, state.mode), state]),
  );
  const attemptsByTask = groupShadowAttemptsByTask(input.attempts ?? []);
  const candidates = buildClassifiedCandidates(
    buildShadowCatalogTasks(input.companies),
    stateByTask,
    attemptsByTask,
    nowMs,
    policy,
  );
  const coreCandidates = candidates.filter(
    ({ classification }) =>
      classification.lane === "core" &&
      classification.due &&
      !classification.paused &&
      !classification.review_hold,
  );
  const backgroundCandidates = candidates.filter(
    ({ classification }) =>
      classification.lane === "background" &&
      classification.due &&
      !classification.paused &&
      !classification.review_hold,
  );
  const core = buildCoreSelection(coreCandidates, policy);
  const background = buildBackgroundSelection(
    backgroundCandidates,
    core.coreSelected.length,
    policy,
  );
  const selected = toSelectedEntries(core.coreSelected, background.selected, policy);
  const deferredCore = core.deferredCore.map(({ classification }) =>
    toDeferredTask(classification),
  );
  const maxDueLatenessMs = deferredCore.reduce((max, task) => Math.max(max, task.lateness_ms), 0);
  return {
    policy_version: policy.version,
    shadow_only: true,
    read_only: true,
    generated_at: new Date(nowMs).toISOString(),
    policy,
    total_active_tasks: candidates.length,
    due_core_count: core.dueCore.length,
    due_background_count: background.dueBackground.length,
    pinned_core_due_count: core.pinnedCoreDueCount,
    core_selected_count: selected.core.length,
    background_selected_count: selected.background.length,
    background_reserved_slots_used: background.reservedUsed,
    background_spill_slots_used: background.spillUsed,
    unused_total_slots: policy.totalSlotsPerRun - selected.core.length - selected.background.length,
    core_deferred_count: deferredCore.length,
    max_due_lateness_ms: maxDueLatenessMs,
    capacity_infeasible: core.reasons.length > 0,
    capacity_infeasible_reasons: core.reasons,
    total_slots_per_run: policy.totalSlotsPerRun,
    core_slots_per_run: policy.coreSlotsPerRun,
    background_slots_per_run: policy.backgroundSlotsPerRun,
    core_slots_per_day: policy.coreSlotsPerDay,
    runs_per_day: policy.runsPerDay,
    core_selected: selected.core,
    background_selected: selected.background,
    selected_task_keys: [
      ...selected.core.map((task) => task.task_key),
      ...selected.background.map((task) => task.task_key),
    ],
    deferred_core: deferredCore,
    classifications: candidates.map(({ classification }) => classification),
  };
}
