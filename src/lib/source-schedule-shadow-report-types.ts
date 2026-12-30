import type { ATSCompanyRow } from "./types";
import type { ShadowSchedulePolicyConfig } from "./source-schedule-policy-types";

export const SOURCE_SCHEDULE_SHADOW_REPORT_VERSION = 1 as const;
export const SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION = "source-schedule-shadow-report-v1";

export const SOURCE_SCHEDULE_SHADOW_ACTUAL_PRESERVATION_DEFINITION =
  "Shadow observation records compare the unchanged cursor-selected actual task keys with hypothetical hybrid selection keys; production HTTP work, upserts, caches, email and last_cron_at remain governed only by the existing cursor-selected batch.";

export const SOURCE_SCHEDULE_SHADOW_EVIDENCE_NOTE =
  "Evidence gate only. Production activation belongs to issue #189 and requires separate Kimi/owner approval after the C3 baseline, at least one complete rotation and seven days of observational shadow data.";

export interface SourceScheduleShadowObservationRecord {
  run_id: string;
  observed_at: string;
  policy_version: string;
  actual_selected_task_keys: string[];
  hypothetical_selected_task_keys: string[];
  hypothetical_core_task_keys: string[];
  hypothetical_background_task_keys: string[];
  core_deferred_count: number;
  max_due_lateness_ms: number;
  capacity_infeasible: boolean;
  due_core_count: number;
  due_background_count: number;
}

export interface SourceScheduleShadowReportInput {
  window_start: string;
  window_end: string;
  generated_at?: string;
  observations: SourceScheduleShadowObservationRecord[];
  catalog?: ATSCompanyRow[];
}

export interface SourceScheduleShadowObservationComparison {
  run_id: string;
  observed_at: string;
  policy_version: string;
  actual_selected_count: number;
  hypothetical_selected_count: number;
  hypothetical_core_count: number;
  hypothetical_background_count: number;
  overlap_count: number;
  actual_only_task_keys: string[];
  hypothetical_only_task_keys: string[];
  core_deferred_count: number;
  max_due_lateness_ms: number;
  capacity_infeasible: boolean;
  due_core_count: number;
  due_background_count: number;
}

export interface SourceScheduleShadowAggregate {
  observation_count: number;
  actual_selected_total: number;
  hypothetical_selected_total: number;
  overlap_total: number;
  actual_only_total: number;
  hypothetical_only_total: number;
  max_core_deferred_count: number;
  max_due_lateness_ms: number;
  capacity_infeasible_run_count: number;
  due_core_total: number;
  due_background_total: number;
}

export interface SourceScheduleShadowRotationCoverage {
  available: boolean;
  reason: string | null;
  definition: string;
  canonical_task_count: number;
  observation_count: number;
  complete_rotation_count: number;
  covered_task_keys: string[];
  uncovered_task_keys: string[];
}

export interface SourceScheduleShadowEvidenceGate {
  required_window_days: number;
  required_complete_rotations: number;
  window_days: number;
  window_satisfied: boolean;
  observation_count: number;
  observations_satisfied: boolean;
  complete_rotation_count: number;
  rotation_satisfied: boolean;
  comparison_available: boolean;
  met: boolean;
  reasons: string[];
  production_activation_authorized: false;
  evaluation_status: "on_hold";
  criteria: string[];
  note: string;
}

export interface SourceScheduleShadowReport {
  report_version: typeof SOURCE_SCHEDULE_SHADOW_REPORT_VERSION;
  output_version: typeof SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION;
  generated_at: string;
  read_only: true;
  shadow_only: true;
  production_scheduling_enabled: false;
  policy: ShadowSchedulePolicyConfig;
  window: {
    start: string;
    end: string;
    duration_ms: number;
    duration_days: number;
    utc_normalized: true;
  };
  definitions: {
    shadow_selection: string;
    actual_preservation: string;
  };
  observations: SourceScheduleShadowObservationComparison[];
  aggregate: SourceScheduleShadowAggregate;
  rotation_coverage: SourceScheduleShadowRotationCoverage;
  evidence_gate: SourceScheduleShadowEvidenceGate;
}
