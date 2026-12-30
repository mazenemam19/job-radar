import type { createAdminClient } from "../supabase/admin";
import type { Database, Json } from "../database.types";
import type { RawJob } from "../types";
import type { AtsRequestTelemetryCollector } from "../sources/ats/request-telemetry";
import type {
  SourceFetchAttemptDraft,
  SourceFetchAttemptRecord,
  SourceFetchAttemptTaskInput,
} from "./source-fetch-attempt-types";

type AdminDb = ReturnType<typeof createAdminClient>;
type SourceFetchAttemptInsert = Database["public"]["Tables"]["source_fetch_attempts"]["Insert"];

const EMPTY_SKIPPED_MESSAGE = "Skipped — time budget exceeded";

interface SourceFetchAttemptSettlement {
  jobs: RawJob[];
  error: string | null;
  rawCount?: number;
}

interface SourceFetchAttemptErrorClassification {
  errorClass: string;
  cooldownBlocked: boolean;
  budgetExceeded: boolean;
}

interface SourceFetchAttemptFlushResult {
  ok: boolean;
  error: string | null;
  dbMs: number;
}

export function createSourceFetchAttemptDraft(
  input: SourceFetchAttemptTaskInput,
  requestTelemetry: SourceFetchAttemptDraft["requestTelemetry"],
): SourceFetchAttemptDraft {
  return {
    ...input,
    startedAt: null,
    completedAt: null,
    state: "selected",
    durationMs: null,
    errorClass: null,
    errorMessage: null,
    cooldownBlocked: false,
    budgetExceeded: false,
    providerRawCount: 0,
    normalizedCount: 0,
    validEmptyCount: 0,
    requestTelemetry,
    jobs: [],
  };
}

export function markSourceFetchAttemptSkipped(attempt: SourceFetchAttemptDraft): void {
  attempt.state = "skipped";
  attempt.completedAt = new Date().toISOString();
  attempt.durationMs = null;
  attempt.budgetExceeded = true;
  attempt.errorClass = "skipped_time_budget";
  attempt.errorMessage = EMPTY_SKIPPED_MESSAGE;
}

interface ErrorClassRule {
  matches: (lower: string) => boolean;
  result: SourceFetchAttemptErrorClassification;
}

const ERROR_CLASS_RULES: ErrorClassRule[] = [
  {
    matches: (lower) => lower.includes("cooldown"),
    result: { errorClass: "cooldown", cooldownBlocked: true, budgetExceeded: false },
  },
  {
    matches: (lower) => lower.includes("budget exceeded"),
    result: { errorClass: "budget_exhausted", cooldownBlocked: false, budgetExceeded: true },
  },
  {
    matches: (lower) => lower.includes("timeout"),
    result: { errorClass: "network", cooldownBlocked: false, budgetExceeded: false },
  },
  {
    matches: (lower) => lower.startsWith("http 429"),
    result: { errorClass: "rate_limited", cooldownBlocked: false, budgetExceeded: false },
  },
  {
    matches: (lower) => lower.startsWith("http "),
    result: { errorClass: "http_error", cooldownBlocked: false, budgetExceeded: false },
  },
  {
    matches: (lower) => lower.includes("parse error") || lower.includes("non-json"),
    result: { errorClass: "parse_error", cooldownBlocked: false, budgetExceeded: false },
  },
  {
    matches: (lower) => lower.includes("hydration failed"),
    result: { errorClass: "hydration_failed", cooldownBlocked: false, budgetExceeded: false },
  },
  {
    matches: (lower) => lower.includes("unexpected") || lower.includes("invalid"),
    result: { errorClass: "invalid_response", cooldownBlocked: false, budgetExceeded: false },
  },
];

const DEFAULT_ERROR_CLASSIFICATION: SourceFetchAttemptErrorClassification = {
  errorClass: "provider_error",
  cooldownBlocked: false,
  budgetExceeded: false,
};

function classifySourceFetchError(
  error: string,
  aborted: boolean,
): SourceFetchAttemptErrorClassification {
  const lower = error.toLowerCase();
  if (aborted || lower.includes("abort")) {
    return { errorClass: "aborted", cooldownBlocked: false, budgetExceeded: false };
  }
  return (
    ERROR_CLASS_RULES.find((rule) => rule.matches(lower))?.result ?? DEFAULT_ERROR_CLASSIFICATION
  );
}

export function settleSourceFetchAttempt(
  attempt: SourceFetchAttemptDraft,
  collector: AtsRequestTelemetryCollector,
  result: SourceFetchAttemptSettlement,
  aborted: boolean,
  startedAtMs: number,
): void {
  const completedAtMs = Date.now();
  attempt.completedAt = new Date(completedAtMs).toISOString();
  attempt.durationMs = Math.max(0, completedAtMs - startedAtMs);
  attempt.requestTelemetry = collector.summary();
  attempt.providerRawCount = result.rawCount ?? result.jobs.length;
  attempt.normalizedCount = result.jobs.length;
  attempt.jobs = result.jobs;

  if (result.error) {
    const classification = classifySourceFetchError(result.error, aborted);
    attempt.state = "failed";
    attempt.errorClass = classification.errorClass;
    attempt.errorMessage = result.error;
    attempt.cooldownBlocked = classification.cooldownBlocked;
    attempt.budgetExceeded = classification.budgetExceeded;
    attempt.validEmptyCount = 0;
    return;
  }

  attempt.errorClass = null;
  attempt.errorMessage = null;
  if (aborted) {
    attempt.state = "failed";
    attempt.errorClass = "aborted";
    attempt.errorMessage = "Aborted";
    attempt.validEmptyCount = 0;
    return;
  }
  if (result.jobs.length === 0) {
    attempt.state = "empty";
    attempt.validEmptyCount = 1;
    return;
  }
  attempt.state = "succeeded";
  attempt.validEmptyCount = 0;
}

function toSourceFetchAttemptInsertRow(record: SourceFetchAttemptRecord): SourceFetchAttemptInsert {
  return {
    run_id: record.runId,
    trigger: record.trigger,
    company_id: record.companyId,
    company_name: record.companyName,
    ats_type: record.atsType,
    slug: record.slug,
    mode: record.mode,
    state: record.state,
    selected_at: record.selectedAt,
    started_at: record.startedAt,
    completed_at: record.completedAt,
    duration_ms: record.durationMs,
    error_class: record.errorClass,
    error_message: record.errorMessage,
    cooldown_blocked: record.cooldownBlocked,
    budget_exceeded: record.budgetExceeded,
    provider_raw_count: record.providerRawCount,
    normalized_count: record.normalizedCount,
    valid_empty_count: record.validEmptyCount,
    request_attempts: record.requestAttempts,
    initial_request_count: record.initialRequestCount,
    retry_count: record.retryCount,
    retry_after_429_count: record.retryAfter429Count,
    list_request_count: record.listRequestCount,
    page_request_count: record.pageRequestCount,
    detail_request_count: record.detailRequestCount,
    cache_hit_detail_count: record.cacheHitDetailCount,
    request_duration_ms: record.requestDurationMs,
    status_class_counts: record.statusClassCounts as unknown as NonNullable<Json>,
    persisted_count: record.persistedCount,
    upsert_failure_count: record.upsertFailureCount,
    lineage_enabled: record.lineageEnabled,
    new_count: record.newCount,
    changed_count: record.changedCount,
    unchanged_count: record.unchangedCount,
    new_de_count: record.newDeCount,
    new_student_count: record.newStudentCount,
    new_de_student_count: record.newDeStudentCount,
    partial_persist: record.partialPersist,
    new_job_ids: record.newJobIds,
    unpersisted_job_ids: record.unpersistedJobIds,
  };
}

export async function flushSourceFetchAttemptsToDB(
  db: AdminDb,
  records: SourceFetchAttemptRecord[],
): Promise<SourceFetchAttemptFlushResult> {
  if (records.length === 0) return { ok: true, error: null, dbMs: 0 };
  const startedAtMs = Date.now();
  try {
    const rows = records.map(toSourceFetchAttemptInsertRow);
    const { error } = await db.from("source_fetch_attempts").insert(rows);
    const dbMs = Math.max(0, Date.now() - startedAtMs);
    if (error) {
      console.error("[source-fetch-attempts] insert failed:", error.message);
      return { ok: false, error: error.message, dbMs };
    }
    return { ok: true, error: null, dbMs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[source-fetch-attempts] insert threw:", message);
    return { ok: false, error: message, dbMs: Math.max(0, Date.now() - startedAtMs) };
  }
}
