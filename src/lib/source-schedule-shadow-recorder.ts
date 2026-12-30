import type { createAdminClient } from "./supabase/admin";
import type { Database, Json } from "./database.types";
import type {
  SourceFetchAttemptDraft,
  SourceFetchAttemptRecord,
} from "./cron/source-fetch-attempt-types";
import type { RawJobUpsertReport } from "./cron/upsert-raw-jobs";
import { finalizeSourceFetchAttempts } from "./cron/source-fetch-attempts-persistence";
import { isSourceScheduleShadowEnabled } from "./source-schedule-shadow-flag";
import type {
  ShadowSchedulePolicyConfig,
  ShadowScheduleSelection,
} from "./source-schedule-policy-types";
import { selectShadowSchedule } from "./source-schedule-selection";
import { loadRecentShadowAttempts, loadShadowScheduleStates } from "./source-schedule-shadow-store";
import { shadowTaskKey } from "./source-schedule-yield";
import type { ATSCompanyRow } from "./types";

type AdminDb = ReturnType<typeof createAdminClient>;
type DatabaseInsertRow =
  Database["public"]["Tables"]["source_schedule_shadow_observations"]["Insert"];

interface ShadowActualComparison {
  actual_selected_task_keys: string[];
  hypothetical_selected_task_keys: string[];
  overlap_task_keys: string[];
  actual_only_task_keys: string[];
  hypothetical_only_task_keys: string[];
  actual_preserved: true;
}

interface ShadowObservationSnapshot {
  policy_version: string;
  generated_at: string;
  actual_comparison: ShadowActualComparison;
  hypothetical: ShadowScheduleSelection;
}

export interface RecordShadowObservationResult {
  enabled: boolean;
  recorded: boolean;
  reason: "recorded" | "disabled" | "error";
  error: string | null;
  selection: ShadowScheduleSelection | null;
}

export interface RecordShadowObservationInput {
  db: AdminDb;
  runId: string;
  observedAt?: string;
  companies: readonly ATSCompanyRow[];
  actualSelectedTaskKeys: readonly string[];
  currentAttempts?: readonly SourceFetchAttemptDraft[];
  upsertReport?: RawJobUpsertReport;
  policy?: ShadowSchedulePolicyConfig;
  enabled?: boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveObservedAt(value: string | undefined): string {
  const observedAt = value ?? new Date().toISOString();
  const ms = Date.parse(observedAt);
  if (!Number.isFinite(ms)) {
    throw new Error("Shadow observation requires a valid observedAt timestamp");
  }
  return new Date(ms).toISOString();
}

function dedupeKeys(keys: readonly string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(key);
  }
  return deduped;
}

function mergeAttempts(
  history: readonly SourceFetchAttemptRecord[],
  current: readonly SourceFetchAttemptRecord[],
): SourceFetchAttemptRecord[] {
  const byKey = new Map<string, SourceFetchAttemptRecord>();
  for (const attempt of history) {
    byKey.set(`${attempt.runId}:${shadowTaskKey(attempt.companyId, attempt.mode)}`, attempt);
  }
  for (const attempt of current) {
    byKey.set(`${attempt.runId}:${shadowTaskKey(attempt.companyId, attempt.mode)}`, attempt);
  }
  return [...byKey.values()];
}

function buildActualComparison(
  actualKeys: readonly string[],
  hypotheticalKeys: readonly string[],
): ShadowActualComparison {
  const normalizedActual = dedupeKeys(actualKeys);
  const actualSet = new Set(normalizedActual);
  const hypotheticalSet = new Set(hypotheticalKeys);
  return {
    actual_selected_task_keys: normalizedActual,
    hypothetical_selected_task_keys: [...hypotheticalKeys],
    overlap_task_keys: normalizedActual.filter((key) => hypotheticalSet.has(key)),
    actual_only_task_keys: normalizedActual.filter((key) => !hypotheticalSet.has(key)),
    hypothetical_only_task_keys: hypotheticalKeys.filter((key) => !actualSet.has(key)),
    actual_preserved: true,
  };
}

function currentRunAttemptRecords(input: RecordShadowObservationInput): SourceFetchAttemptRecord[] {
  if (!input.currentAttempts || !input.upsertReport) return [];
  return finalizeSourceFetchAttempts([...input.currentAttempts], input.upsertReport);
}

function buildObservationRow(
  input: RecordShadowObservationInput,
  selection: ShadowScheduleSelection,
  actualKeys: string[],
): DatabaseInsertRow {
  const comparison = buildActualComparison(actualKeys, selection.selected_task_keys);
  const snapshot: ShadowObservationSnapshot = {
    policy_version: selection.policy_version,
    generated_at: selection.generated_at,
    actual_comparison: comparison,
    hypothetical: selection,
  };
  return {
    run_id: input.runId,
    observed_at: selection.generated_at,
    policy_version: selection.policy_version,
    actual_selected_task_keys: comparison.actual_selected_task_keys,
    hypothetical_selected_task_keys: comparison.hypothetical_selected_task_keys,
    hypothetical_core_task_keys: selection.core_selected.map((task) => task.task_key),
    hypothetical_background_task_keys: selection.background_selected.map((task) => task.task_key),
    core_deferred_count: selection.core_deferred_count,
    max_due_lateness_ms: selection.max_due_lateness_ms,
    capacity_infeasible: selection.capacity_infeasible,
    due_core_count: selection.due_core_count,
    due_background_count: selection.due_background_count,
    selection_snapshot: snapshot as unknown as NonNullable<Json>,
  };
}

export async function recordSourceScheduleShadowObservation(
  input: RecordShadowObservationInput,
): Promise<RecordShadowObservationResult> {
  const enabled = input.enabled ?? isSourceScheduleShadowEnabled();
  if (!enabled) {
    return {
      enabled: false,
      recorded: false,
      reason: "disabled",
      error: null,
      selection: null,
    };
  }
  try {
    const observedAt = resolveObservedAt(input.observedAt);
    const [states, historyAttempts] = await Promise.all([
      loadShadowScheduleStates(input.db),
      loadRecentShadowAttempts(input.db),
    ]);
    const attempts = mergeAttempts(historyAttempts, currentRunAttemptRecords(input));
    const selection = selectShadowSchedule({
      companies: input.companies,
      states,
      attempts,
      now: observedAt,
      policy: input.policy,
    });
    const row = buildObservationRow(input, selection, [...input.actualSelectedTaskKeys]);
    const { error } = await input.db.from("source_schedule_shadow_observations").insert(row);
    if (error) {
      console.error("[source-schedule-shadow] observation insert failed:", error.message);
      return {
        enabled: true,
        recorded: false,
        reason: "error",
        error: error.message,
        selection,
      };
    }
    return {
      enabled: true,
      recorded: true,
      reason: "recorded",
      error: null,
      selection,
    };
  } catch (error) {
    const message = errorMessage(error);
    console.error("[source-schedule-shadow] observation failed:", message);
    return {
      enabled: true,
      recorded: false,
      reason: "error",
      error: message,
      selection: null,
    };
  }
}
