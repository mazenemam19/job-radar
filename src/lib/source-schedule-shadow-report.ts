import { normalizeSourceBaselineWindow } from "./source-baseline-window";
import {
  SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS,
  SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS,
  SHADOW_SCHEDULE_POLICY_FIXTURE,
  SHADOW_SCHEDULE_SELECTION_DEFINITION,
} from "./source-schedule-policy-types";
import {
  SOURCE_SCHEDULE_SHADOW_ACTUAL_PRESERVATION_DEFINITION,
  SOURCE_SCHEDULE_SHADOW_EVIDENCE_NOTE,
  SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION,
  SOURCE_SCHEDULE_SHADOW_REPORT_VERSION,
  type SourceScheduleShadowAggregate,
  type SourceScheduleShadowEvidenceGate,
  type SourceScheduleShadowObservationComparison,
  type SourceScheduleShadowObservationRecord,
  type SourceScheduleShadowReport,
  type SourceScheduleShadowReportInput,
  type SourceScheduleShadowRotationCoverage,
} from "./source-schedule-shadow-report-types";
import { buildShadowCatalogTasks } from "./source-schedule-selection";

const ROTATION_DEFINITION =
  "Complete rotation counts contiguous observation-segment coverage of every active catalog task key (active ats_companies pipeline_local/pipeline_global tasks ordered by created_at, id, local before global) within the frozen UTC window; a rotation completes when the running segment first covers every canonical task key and then resets for the next segment.";

function inWindow(
  observation: SourceScheduleShadowObservationRecord,
  startMs: number,
  endMs: number,
): boolean {
  const ms = Date.parse(observation.observed_at);
  return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
}

function compareObservations(
  left: SourceScheduleShadowObservationRecord,
  right: SourceScheduleShadowObservationRecord,
): number {
  const leftMs = Date.parse(left.observed_at);
  const rightMs = Date.parse(right.observed_at);
  if (leftMs !== rightMs) return leftMs - rightMs;
  return left.run_id.localeCompare(right.run_id);
}

function compareObservation(
  observation: SourceScheduleShadowObservationRecord,
): SourceScheduleShadowObservationComparison {
  const actual = observation.actual_selected_task_keys;
  const hypothetical = observation.hypothetical_selected_task_keys;
  const actualSet = new Set(actual);
  const hypotheticalSet = new Set(hypothetical);
  return {
    run_id: observation.run_id,
    observed_at: observation.observed_at,
    policy_version: observation.policy_version,
    actual_selected_count: actual.length,
    hypothetical_selected_count: hypothetical.length,
    hypothetical_core_count: observation.hypothetical_core_task_keys.length,
    hypothetical_background_count: observation.hypothetical_background_task_keys.length,
    overlap_count: actual.filter((key) => hypotheticalSet.has(key)).length,
    actual_only_task_keys: actual.filter((key) => !hypotheticalSet.has(key)),
    hypothetical_only_task_keys: hypothetical.filter((key) => !actualSet.has(key)),
    core_deferred_count: observation.core_deferred_count,
    max_due_lateness_ms: observation.max_due_lateness_ms,
    capacity_infeasible: observation.capacity_infeasible,
    due_core_count: observation.due_core_count,
    due_background_count: observation.due_background_count,
  };
}

function buildAggregate(
  comparisons: readonly SourceScheduleShadowObservationComparison[],
): SourceScheduleShadowAggregate {
  return {
    observation_count: comparisons.length,
    actual_selected_total: comparisons.reduce((sum, row) => sum + row.actual_selected_count, 0),
    hypothetical_selected_total: comparisons.reduce(
      (sum, row) => sum + row.hypothetical_selected_count,
      0,
    ),
    overlap_total: comparisons.reduce((sum, row) => sum + row.overlap_count, 0),
    actual_only_total: comparisons.reduce((sum, row) => sum + row.actual_only_task_keys.length, 0),
    hypothetical_only_total: comparisons.reduce(
      (sum, row) => sum + row.hypothetical_only_task_keys.length,
      0,
    ),
    max_core_deferred_count: comparisons.reduce(
      (max, row) => Math.max(max, row.core_deferred_count),
      0,
    ),
    max_due_lateness_ms: comparisons.reduce(
      (max, row) => Math.max(max, row.max_due_lateness_ms),
      0,
    ),
    capacity_infeasible_run_count: comparisons.filter((row) => row.capacity_infeasible).length,
    due_core_total: comparisons.reduce((sum, row) => sum + row.due_core_count, 0),
    due_background_total: comparisons.reduce((sum, row) => sum + row.due_background_count, 0),
  };
}

function buildRotationCoverage(
  observations: readonly SourceScheduleShadowObservationRecord[],
  catalog: SourceScheduleShadowReportInput["catalog"],
): SourceScheduleShadowRotationCoverage {
  if (!catalog) {
    return {
      available: false,
      reason: "Catalog snapshot not provided; rotation coverage is unavailable.",
      definition: ROTATION_DEFINITION,
      canonical_task_count: 0,
      observation_count: observations.length,
      complete_rotation_count: 0,
      covered_task_keys: [],
      uncovered_task_keys: [],
    };
  }
  const canonicalKeys = buildShadowCatalogTasks(catalog).map((task) => task.task_key);
  const canonicalSet = new Set(canonicalKeys);
  let segment = new Set<string>();
  let completeRotationCount = 0;
  for (const observation of observations) {
    for (const key of observation.actual_selected_task_keys) {
      if (canonicalSet.has(key)) segment.add(key);
    }
    if (canonicalSet.size > 0 && canonicalKeys.every((key) => segment.has(key))) {
      completeRotationCount += 1;
      segment = new Set<string>();
    }
  }
  const covered = [...segment].sort((left, right) => left.localeCompare(right));
  const trailingIncomplete = completeRotationCount === 0 || segment.size > 0;
  return {
    available: true,
    reason: null,
    definition: ROTATION_DEFINITION,
    canonical_task_count: canonicalKeys.length,
    observation_count: observations.length,
    complete_rotation_count: completeRotationCount,
    covered_task_keys: covered,
    uncovered_task_keys: trailingIncomplete ? canonicalKeys.filter((key) => !segment.has(key)) : [],
  };
}

function buildEvidenceGate(
  windowDays: number,
  comparisons: readonly SourceScheduleShadowObservationComparison[],
  rotation: SourceScheduleShadowRotationCoverage,
): SourceScheduleShadowEvidenceGate {
  const windowSatisfied = windowDays >= SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS;
  const observationsSatisfied = comparisons.length > 0;
  const rotationSatisfied =
    rotation.available &&
    rotation.complete_rotation_count >= SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS;
  const comparisonAvailable = comparisons.length > 0;
  const reasons: string[] = [];
  if (!observationsSatisfied) {
    reasons.push("No shadow observation rows fall inside the frozen window.");
  }
  if (!windowSatisfied) {
    reasons.push(
      `Frozen window covers ${windowDays.toFixed(2)} days; ${SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS} days are required.`,
    );
  }
  if (!rotation.available) {
    reasons.push(`Rotation coverage is unavailable: ${rotation.reason ?? "unknown reason"}`);
  } else if (!rotationSatisfied) {
    reasons.push(
      `Complete rotations ${rotation.complete_rotation_count}; ${SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS} is required.`,
    );
  }
  return {
    required_window_days: SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS,
    required_complete_rotations: SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS,
    window_days: windowDays,
    window_satisfied: windowSatisfied,
    observation_count: comparisons.length,
    observations_satisfied: observationsSatisfied,
    complete_rotation_count: rotation.complete_rotation_count,
    rotation_satisfied: rotationSatisfied,
    comparison_available: comparisonAvailable,
    met: windowSatisfied && observationsSatisfied && rotationSatisfied && comparisonAvailable,
    reasons,
    production_activation_authorized: false,
    evaluation_status: "on_hold",
    criteria: [
      `Frozen UTC observation window length >= ${SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS} days.`,
      `At least ${SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS} complete active-catalog selection rotation inside the window.`,
      "At least one recorded actual-vs-hypothetical selection comparison inside the window.",
      "Production activation remains unauthorized; issue #189 requires separate Kimi/owner approval.",
    ],
    note: SOURCE_SCHEDULE_SHADOW_EVIDENCE_NOTE,
  };
}

export function buildSourceScheduleShadowReport(
  input: SourceScheduleShadowReportInput,
): SourceScheduleShadowReport {
  const window = normalizeSourceBaselineWindow(input.window_start, input.window_end);
  const generatedAt = input.generated_at ?? window.end;
  if (!Number.isFinite(Date.parse(generatedAt))) {
    throw new Error("Shadow schedule report requires a valid generated_at timestamp");
  }
  const inWindowObservations = input.observations
    .filter((observation) => inWindow(observation, window.startMs, window.endMs))
    .sort(compareObservations);
  const comparisons = inWindowObservations.map(compareObservation);
  const aggregate = buildAggregate(comparisons);
  const rotationCoverage = buildRotationCoverage(inWindowObservations, input.catalog);
  const evidenceGate = buildEvidenceGate(window.durationDays, comparisons, rotationCoverage);
  return {
    report_version: SOURCE_SCHEDULE_SHADOW_REPORT_VERSION,
    output_version: SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION,
    generated_at: new Date(Date.parse(generatedAt)).toISOString(),
    read_only: true,
    shadow_only: true,
    production_scheduling_enabled: false,
    policy: { ...SHADOW_SCHEDULE_POLICY_FIXTURE },
    window: {
      start: window.start,
      end: window.end,
      duration_ms: window.durationMs,
      duration_days: window.durationDays,
      utc_normalized: true,
    },
    definitions: {
      shadow_selection: SHADOW_SCHEDULE_SELECTION_DEFINITION,
      actual_preservation: SOURCE_SCHEDULE_SHADOW_ACTUAL_PRESERVATION_DEFINITION,
    },
    observations: comparisons,
    aggregate,
    rotation_coverage: rotationCoverage,
    evidence_gate: evidenceGate,
  };
}
