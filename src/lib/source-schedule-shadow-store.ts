import type { createAdminClient } from "./supabase/admin";
import type { Database } from "./database.types";
import type { AtsRequestTelemetrySummary } from "./sources/ats/request-telemetry";
import type {
  CronRunTrigger,
  SourceFetchAttemptRecord,
  SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";
import type {
  ShadowScheduleDueClass,
  ShadowScheduleManualOverrideKind,
  ShadowScheduleReviewState,
  SourceScheduleStateInput,
} from "./source-schedule-policy-types";
import type { SourceScheduleShadowObservationRecord } from "./source-schedule-shadow-report-types";
import type { ATSCompanyRow, ATSType, JobMode } from "./types";

type AdminDb = ReturnType<typeof createAdminClient>;
type ScheduleStateRow = Database["public"]["Tables"]["source_schedule_state"]["Row"];
type AttemptRow = Database["public"]["Tables"]["source_fetch_attempts"]["Row"];
type ObservationRow = Database["public"]["Tables"]["source_schedule_shadow_observations"]["Row"];

const SHADOW_SCHEDULE_STATE_PAGE_SIZE = 1000;
const SHADOW_SCHEDULE_ATTEMPT_PAGE_SIZE = 1000;
const SHADOW_SCHEDULE_OBSERVATION_PAGE_SIZE = 1000;
const SHADOW_SCHEDULE_CATALOG_PAGE_SIZE = 1000;

const SCHEDULE_STATE_COLUMNS = [
  "company_id",
  "mode",
  "next_eligible_at",
  "due_class",
  "manual_override_kind",
  "manual_override_until",
  "manual_override_reason",
  "manual_override_set_at",
  "last_selected_at",
  "last_started_at",
  "last_completed_at",
  "last_success_at",
  "transient_failure_count",
  "hard_failure_count",
  "low_relevance_count",
  "review_state",
  "review_updated_at",
  "fairness_cycle_key",
  "schedule_score",
  "cadence_class",
  "priority_class",
  "paused_until",
].join(",");

const OBSERVATION_COLUMNS = [
  "run_id",
  "observed_at",
  "policy_version",
  "actual_selected_task_keys",
  "hypothetical_selected_task_keys",
  "hypothetical_core_task_keys",
  "hypothetical_background_task_keys",
  "core_deferred_count",
  "max_due_lateness_ms",
  "capacity_infeasible",
  "due_core_count",
  "due_background_count",
].join(",");

const DUE_CLASSES = new Set<string>([
  "due",
  "not_due",
  "deferred",
  "paused",
  "manual_override",
  "unknown",
]);
const OVERRIDE_KINDS = new Set<string>(["force_due", "defer", "pause", "clear"]);
const REVIEW_STATES = new Set<string>(["unreviewed", "watch", "needs_review", "reviewed"]);

function asDueClass(value: string): ShadowScheduleDueClass {
  return DUE_CLASSES.has(value) ? (value as ShadowScheduleDueClass) : "unknown";
}

function asOverrideKind(value: string | null): ShadowScheduleManualOverrideKind | null {
  return value !== null && OVERRIDE_KINDS.has(value)
    ? (value as ShadowScheduleManualOverrideKind)
    : null;
}

function asReviewState(value: string): ShadowScheduleReviewState {
  return REVIEW_STATES.has(value) ? (value as ShadowScheduleReviewState) : "unreviewed";
}

function asMode(value: string): JobMode {
  return value === "local" ? "local" : "global";
}

function toShadowScheduleStateInput(row: ScheduleStateRow): SourceScheduleStateInput {
  return {
    companyId: row.company_id,
    mode: asMode(row.mode),
    nextEligibleAt: row.next_eligible_at,
    dueClass: asDueClass(row.due_class),
    manualOverrideKind: asOverrideKind(row.manual_override_kind),
    manualOverrideUntil: row.manual_override_until,
    manualOverrideReason: row.manual_override_reason,
    manualOverrideSetAt: row.manual_override_set_at,
    lastSelectedAt: row.last_selected_at,
    lastStartedAt: row.last_started_at,
    lastCompletedAt: row.last_completed_at,
    lastSuccessAt: row.last_success_at,
    transientFailureCount: row.transient_failure_count,
    hardFailureCount: row.hard_failure_count,
    lowRelevanceCount: row.low_relevance_count,
    reviewState: asReviewState(row.review_state),
    reviewUpdatedAt: row.review_updated_at,
    fairnessCycleKey: row.fairness_cycle_key,
    scheduleScore: row.schedule_score,
    cadenceClass: row.cadence_class,
    priorityClass: row.priority_class,
    pausedUntil: row.paused_until,
  };
}

function toShadowAttemptRecord(row: AttemptRow): SourceFetchAttemptRecord {
  return {
    runId: row.run_id,
    trigger: row.trigger as CronRunTrigger,
    companyId: row.company_id,
    companyName: row.company_name,
    atsType: row.ats_type as ATSType,
    slug: row.slug,
    mode: asMode(row.mode),
    state: row.state as SourceFetchAttemptState,
    selectedAt: row.selected_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    errorClass: row.error_class,
    errorMessage: row.error_message,
    cooldownBlocked: row.cooldown_blocked,
    budgetExceeded: row.budget_exceeded,
    providerRawCount: row.provider_raw_count,
    normalizedCount: row.normalized_count,
    validEmptyCount: row.valid_empty_count,
    requestAttempts: row.request_attempts,
    initialRequestCount: row.initial_request_count,
    retryCount: row.retry_count,
    retryAfter429Count: row.retry_after_429_count,
    listRequestCount: row.list_request_count,
    pageRequestCount: row.page_request_count,
    detailRequestCount: row.detail_request_count,
    cacheHitDetailCount: row.cache_hit_detail_count,
    requestDurationMs: row.request_duration_ms,
    statusClassCounts:
      row.status_class_counts as unknown as AtsRequestTelemetrySummary["statusClassCounts"],
    persistedCount: row.persisted_count,
    upsertFailureCount: row.upsert_failure_count,
    lineageEnabled: row.lineage_enabled,
    newCount: row.new_count,
    changedCount: row.changed_count,
    unchangedCount: row.unchanged_count,
    newDeCount: row.new_de_count,
    newStudentCount: row.new_student_count,
    newDeStudentCount: row.new_de_student_count,
    partialPersist: row.partial_persist,
    newJobIds: row.new_job_ids,
    unpersistedJobIds: row.unpersisted_job_ids,
  };
}

function toShadowObservationRecord(row: ObservationRow): SourceScheduleShadowObservationRecord {
  return {
    run_id: row.run_id,
    observed_at: row.observed_at,
    policy_version: row.policy_version,
    actual_selected_task_keys: row.actual_selected_task_keys,
    hypothetical_selected_task_keys: row.hypothetical_selected_task_keys,
    hypothetical_core_task_keys: row.hypothetical_core_task_keys,
    hypothetical_background_task_keys: row.hypothetical_background_task_keys,
    core_deferred_count: row.core_deferred_count,
    max_due_lateness_ms: row.max_due_lateness_ms,
    capacity_infeasible: row.capacity_infeasible,
    due_core_count: row.due_core_count,
    due_background_count: row.due_background_count,
  };
}

export async function loadShadowScheduleStates(db: AdminDb): Promise<SourceScheduleStateInput[]> {
  const rows: ScheduleStateRow[] = [];
  for (let from = 0; ; from += SHADOW_SCHEDULE_STATE_PAGE_SIZE) {
    const { data, error } = await db
      .from("source_schedule_state")
      .select(SCHEDULE_STATE_COLUMNS)
      .order("company_id", { ascending: true })
      .order("mode", { ascending: true })
      .range(from, from + SHADOW_SCHEDULE_STATE_PAGE_SIZE - 1);
    if (error) throw new Error(`Failed to load source_schedule_state: ${error.message}`);
    const page = (data ?? []) as unknown as ScheduleStateRow[];
    rows.push(...page);
    if (page.length < SHADOW_SCHEDULE_STATE_PAGE_SIZE) break;
  }
  return rows.map(toShadowScheduleStateInput);
}

export async function loadRecentShadowAttempts(db: AdminDb): Promise<SourceFetchAttemptRecord[]> {
  const rows: AttemptRow[] = [];
  for (let from = 0; ; from += SHADOW_SCHEDULE_ATTEMPT_PAGE_SIZE) {
    const { data, error } = await db
      .from("source_fetch_attempts")
      .select("*")
      .order("selected_at", { ascending: false })
      .order("run_id", { ascending: true })
      .order("company_id", { ascending: true })
      .order("mode", { ascending: true })
      .range(from, from + SHADOW_SCHEDULE_ATTEMPT_PAGE_SIZE - 1);
    if (error) throw new Error(`Failed to load source_fetch_attempts: ${error.message}`);
    const page = (data ?? []) as unknown as AttemptRow[];
    rows.push(...page);
    if (page.length < SHADOW_SCHEDULE_ATTEMPT_PAGE_SIZE) break;
  }
  return rows.map(toShadowAttemptRecord);
}

export async function loadShadowScheduleObservations(
  db: AdminDb,
  windowStart: string,
  windowEnd: string,
): Promise<SourceScheduleShadowObservationRecord[]> {
  const rows: ObservationRow[] = [];
  for (let from = 0; ; from += SHADOW_SCHEDULE_OBSERVATION_PAGE_SIZE) {
    const { data, error } = await db
      .from("source_schedule_shadow_observations")
      .select(OBSERVATION_COLUMNS)
      .gte("observed_at", windowStart)
      .lte("observed_at", windowEnd)
      .order("observed_at", { ascending: true })
      .order("run_id", { ascending: true })
      .range(from, from + SHADOW_SCHEDULE_OBSERVATION_PAGE_SIZE - 1);
    if (error)
      throw new Error(`Failed to load source_schedule_shadow_observations: ${error.message}`);
    const page = (data ?? []) as unknown as ObservationRow[];
    rows.push(...page);
    if (page.length < SHADOW_SCHEDULE_OBSERVATION_PAGE_SIZE) break;
  }
  return rows.map(toShadowObservationRecord);
}

function toShadowCatalogRow(
  row: Database["public"]["Tables"]["ats_companies"]["Row"],
): ATSCompanyRow {
  return {
    id: row.id,
    name: row.name,
    ats: row.ats as ATSType,
    slug: row.slug,
    country: row.country,
    country_flag: row.country_flag,
    city: row.city,
    pipeline_local: row.pipeline_local,
    pipeline_global: row.pipeline_global,
    is_active: row.is_active,
    is_featured: row.is_featured,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function loadShadowCatalog(db: AdminDb): Promise<ATSCompanyRow[]> {
  const rows: Database["public"]["Tables"]["ats_companies"]["Row"][] = [];
  for (let from = 0; ; from += SHADOW_SCHEDULE_CATALOG_PAGE_SIZE) {
    const { data, error } = await db
      .from("ats_companies")
      .select("*")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + SHADOW_SCHEDULE_CATALOG_PAGE_SIZE - 1);
    if (error) throw new Error(`Failed to load ats_companies catalog: ${error.message}`);
    const page = (data ?? []) as unknown as Database["public"]["Tables"]["ats_companies"]["Row"][];
    rows.push(...page);
    if (page.length < SHADOW_SCHEDULE_CATALOG_PAGE_SIZE) break;
  }
  return rows.map(toShadowCatalogRow);
}
