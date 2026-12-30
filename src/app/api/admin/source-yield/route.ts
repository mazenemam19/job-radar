import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildSourceFetchTelemetryReport } from "@/lib/source-fetch-telemetry-report";
import {
  SOURCE_YIELD_WINDOW_DAYS,
  type SourceYieldPostingFact,
} from "@/lib/source-fetch-telemetry-report-types";
import type { AtsRequestTelemetrySummary } from "@/lib/sources/ats/request-telemetry";
import type {
  CronRunTrigger,
  SourceFetchAttemptRecord,
  SourceFetchAttemptState,
} from "@/lib/cron/source-fetch-attempt-types";
import type { Database } from "@/lib/database.types";
import type { ATSType, JobMode } from "@/lib/types";

type AttemptRow = Database["public"]["Tables"]["source_fetch_attempts"]["Row"];

interface PostingRow {
  id: string;
  posted_at: string | null;
  first_seen_at: string | null;
  date_unknown: boolean;
}

const ATTEMPT_PAGE_SIZE = 1000;
const POSTING_CHUNK_SIZE = 150;
const DAY_MS = 86_400_000;
const ATTEMPT_COLUMNS = [
  "run_id",
  "trigger",
  "company_id",
  "company_name",
  "ats_type",
  "slug",
  "mode",
  "state",
  "selected_at",
  "started_at",
  "completed_at",
  "duration_ms",
  "error_class",
  "error_message",
  "cooldown_blocked",
  "budget_exceeded",
  "provider_raw_count",
  "normalized_count",
  "valid_empty_count",
  "request_attempts",
  "initial_request_count",
  "retry_count",
  "retry_after_429_count",
  "list_request_count",
  "page_request_count",
  "detail_request_count",
  "cache_hit_detail_count",
  "request_duration_ms",
  "status_class_counts",
  "persisted_count",
  "upsert_failure_count",
  "lineage_enabled",
  "new_count",
  "changed_count",
  "unchanged_count",
  "new_de_count",
  "new_student_count",
  "new_de_student_count",
  "partial_persist",
  "new_job_ids",
  "unpersisted_job_ids",
].join(",");

function toAttemptRecord(row: AttemptRow): SourceFetchAttemptRecord {
  return {
    runId: row.run_id,
    trigger: row.trigger as CronRunTrigger,
    companyId: row.company_id,
    companyName: row.company_name,
    atsType: row.ats_type as ATSType,
    slug: row.slug,
    mode: row.mode as JobMode,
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

async function loadPostingFacts(
  db: ReturnType<typeof createAdminClient>,
  jobIds: string[],
): Promise<{ facts: SourceYieldPostingFact[]; error: string | null }> {
  const facts: SourceYieldPostingFact[] = [];
  for (let index = 0; index < jobIds.length; index += POSTING_CHUNK_SIZE) {
    const chunk = jobIds.slice(index, index + POSTING_CHUNK_SIZE);
    const { data, error } = await db
      .from("raw_jobs")
      .select("id,posted_at,first_seen_at,date_unknown")
      .in("id", chunk);
    if (error) return { facts, error: error.message };
    for (const row of (data ?? []) as unknown as PostingRow[]) {
      facts.push({
        jobId: row.id,
        postedAt: row.posted_at,
        firstSeenAt: row.first_seen_at,
        dateUnknown: row.date_unknown,
      });
    }
  }
  return { facts, error: null };
}

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  const db = createAdminClient();
  const generatedAt = new Date().toISOString();
  const snapshotMs = Date.parse(generatedAt);
  const maxWindowDays = Math.max(...SOURCE_YIELD_WINDOW_DAYS);
  const windowStart = new Date(snapshotMs - maxWindowDays * DAY_MS).toISOString();
  const attemptRows: AttemptRow[] = [];
  let from = 0;
  for (;;) {
    let result: { data: unknown; error: { message: string } | null };
    try {
      result = await db
        .from("source_fetch_attempts")
        .select(ATTEMPT_COLUMNS)
        .gte("selected_at", windowStart)
        .lte("selected_at", generatedAt)
        .order("selected_at", { ascending: false })
        .order("run_id", { ascending: true })
        .order("company_id", { ascending: true })
        .order("mode", { ascending: true })
        .range(from, from + ATTEMPT_PAGE_SIZE - 1);
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        { status: 500 },
      );
    }
    if (result.error)
      return NextResponse.json({ ok: false, error: result.error.message }, { status: 500 });
    const page = (result.data ?? []) as AttemptRow[];
    attemptRows.push(...page);
    if (page.length < ATTEMPT_PAGE_SIZE) break;
    from += ATTEMPT_PAGE_SIZE;
  }

  const attempts = attemptRows.map(toAttemptRecord);
  const jobIds = Array.from(new Set(attempts.flatMap((attempt) => attempt.newJobIds)));
  const postingResult = await loadPostingFacts(db, jobIds);
  if (postingResult.error) {
    return NextResponse.json({ ok: false, error: postingResult.error }, { status: 500 });
  }

  const report = buildSourceFetchTelemetryReport({
    generatedAt,
    snapshotAt: generatedAt,
    attempts,
    postings: postingResult.facts,
  });

  return NextResponse.json({
    ok: true,
    data: {
      ...report,
      query: { pageSize: ATTEMPT_PAGE_SIZE, attemptsLoaded: attempts.length, truncated: false },
    },
  });
}
