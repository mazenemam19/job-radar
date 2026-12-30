import type { createAdminClient } from "./supabase/admin";
import type { Database } from "./database.types";
import { JOB_EMPLOYMENT_TYPES } from "./search-profile";
import { buildSourceBaselineReport } from "./source-baseline-report";
import { normalizeSourceBaselineWindow } from "./source-baseline-window";
import {
  SOURCE_BASELINE_ATTEMPT_COLUMNS,
  SOURCE_BASELINE_CATALOG_COLUMNS,
  SOURCE_BASELINE_POSTING_COLUMNS,
  type RawJobFirstSeenBasis,
  type SourceBaselineCatalogSource,
  type SourceBaselinePostingFact,
  type SourceBaselineReportInput,
} from "./source-baseline-report-types";
import type { SourceBaselineReport } from "./source-baseline-report-output-types";
import type { AtsRequestTelemetrySummary } from "./sources/ats/request-telemetry";
import type {
  CronRunTrigger,
  SourceFetchAttemptRecord,
  SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";
import type { ATSType, JobEmploymentType, JobMode } from "./types";

type AdminDb = ReturnType<typeof createAdminClient>;
type AttemptRow = Database["public"]["Tables"]["source_fetch_attempts"]["Row"];

interface PostingRow {
  id: string;
  posted_at: string | null;
  first_seen_at: string | null;
  first_seen_basis: string;
  date_unknown: boolean;
  country_code: string | null;
  employment_types: string[];
  title: string;
  description: string;
}

interface CatalogRow {
  id: string;
  name: string;
  ats: string;
  slug: string;
  created_at: string;
  pipeline_local: boolean;
  pipeline_global: boolean;
  is_active: boolean;
}

const PAGE_SIZE = 1000;
const POSTING_CHUNK_SIZE = 150;
const ALLOWED_EMPLOYMENT_TYPES = new Set<string>(JOB_EMPLOYMENT_TYPES);

export interface SourceBaselineReportOptions {
  windowStart: string;
  windowEnd: string;
  generatedAt?: string;
}

function toEmploymentTypes(values: readonly string[] | null | undefined): JobEmploymentType[] {
  return (values ?? []).filter((value): value is JobEmploymentType =>
    ALLOWED_EMPLOYMENT_TYPES.has(value),
  );
}

function toFirstSeenBasis(value: string): RawJobFirstSeenBasis {
  return value === "observed" ? "observed" : "legacy_baseline";
}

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

function toPostingFact(row: PostingRow): SourceBaselinePostingFact {
  return {
    jobId: row.id,
    postedAt: row.posted_at,
    firstSeenAt: row.first_seen_at,
    firstSeenBasis: toFirstSeenBasis(row.first_seen_basis),
    dateUnknown: row.date_unknown,
    countryCode: row.country_code,
    employmentTypes: toEmploymentTypes(row.employment_types),
    title: row.title,
    description: row.description,
  };
}

function toCatalogSource(row: CatalogRow): SourceBaselineCatalogSource {
  return {
    companyId: row.id,
    companyName: row.name,
    atsType: row.ats as ATSType,
    slug: row.slug,
    createdAt: row.created_at,
    pipelineLocal: row.pipeline_local,
    pipelineGlobal: row.pipeline_global,
    isActive: row.is_active,
  };
}

async function loadAttempts(
  db: AdminDb,
  windowStart: string,
  windowEnd: string,
): Promise<SourceFetchAttemptRecord[]> {
  const rows: AttemptRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await db
      .from("source_fetch_attempts")
      .select(SOURCE_BASELINE_ATTEMPT_COLUMNS.join(","))
      .gte("selected_at", windowStart)
      .lte("selected_at", windowEnd)
      .order("selected_at", { ascending: true })
      .order("run_id", { ascending: true })
      .order("company_id", { ascending: true })
      .order("mode", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Failed to load source_fetch_attempts: ${error.message}`);
    const page = (data ?? []) as unknown as AttemptRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows.map(toAttemptRecord);
}

async function loadPostings(
  db: AdminDb,
  jobIds: string[],
): Promise<SourceBaselinePostingFact[]> {
  if (jobIds.length === 0) return [];
  const facts: SourceBaselinePostingFact[] = [];
  for (let index = 0; index < jobIds.length; index += POSTING_CHUNK_SIZE) {
    const chunk = jobIds.slice(index, index + POSTING_CHUNK_SIZE);
    const { data, error } = await db
      .from("raw_jobs")
      .select(SOURCE_BASELINE_POSTING_COLUMNS.join(","))
      .in("id", chunk)
      .order("id", { ascending: true });
    if (error) throw new Error(`Failed to load raw_jobs postings: ${error.message}`);
    for (const row of (data ?? []) as unknown as PostingRow[]) {
      facts.push(toPostingFact(row));
    }
  }
  return facts;
}

async function loadCatalog(db: AdminDb): Promise<SourceBaselineCatalogSource[]> {
  const rows: CatalogRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await db
      .from("ats_companies")
      .select(SOURCE_BASELINE_CATALOG_COLUMNS.join(","))
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Failed to load ats_companies catalog: ${error.message}`);
    const page = (data ?? []) as unknown as CatalogRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows.map(toCatalogSource);
}

export async function loadSourceBaselineReportInput(
  db: AdminDb,
  options: SourceBaselineReportOptions,
): Promise<SourceBaselineReportInput> {
  const window = normalizeSourceBaselineWindow(options.windowStart, options.windowEnd);
  const attempts = await loadAttempts(db, window.start, window.end);
  const jobIds = Array.from(
    new Set(attempts.flatMap((attempt) => attempt.newJobIds)),
  ).sort((left, right) => left.localeCompare(right));
  const postings = await loadPostings(db, jobIds);
  const catalog = await loadCatalog(db);
  return {
    windowStart: window.start,
    windowEnd: window.end,
    generatedAt: options.generatedAt,
    attempts,
    postings,
    catalog,
  };
}

export async function generateSourceBaselineReport(
  db: AdminDb,
  options: SourceBaselineReportOptions,
): Promise<SourceBaselineReport> {
  const input = await loadSourceBaselineReportInput(db, options);
  return buildSourceBaselineReport(input);
}
