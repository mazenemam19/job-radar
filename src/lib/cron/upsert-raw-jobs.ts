import type { createAdminClient } from "../supabase/admin";
import type { Json } from "../database.types";
import type { RawJob } from "../types";
import {
  computeRawJobContentHash,
  resolveWorkAuthorizationStatus,
  type RawJobUpsertOutcome,
} from "./raw-job-lineage";

const CHUNK_SIZE = 500;

type AdminDb = ReturnType<typeof createAdminClient>;

const LEGACY_PIPELINE_PREFIX = /^(?:local|global|visa)_/;
const LEGACY_PIPELINE_NAMES = ["local", "global", "visa"] as const;
const LINEAGE_DISABLED_VALUES = new Set(["0", "false", "off", "no"]);

export type { RawJobUpsertOutcome } from "./raw-job-lineage";

export interface RawJobUpsertOptions {
  /** Observing run identity persisted on every row this call reaches. */
  runId?: string | null;
}

export interface RawJobUpsertRowOutcome {
  id: string;
  outcome: RawJobUpsertOutcome;
}

export interface RawJobUpsertReport {
  errors: string[];
  /** Row-level lineage outcomes for chunks accepted by the lineage RPC. */
  outcomes: RawJobUpsertRowOutcome[];
  /** Canonical IDs not confirmed persisted because their chunk failed or was skipped. */
  nonPersistedIds: string[];
  /** False when RAW_JOB_LINEAGE_ENABLED bypassed the lineage RPC. */
  lineageEnabled: boolean;
  /** Input job id to resolved raw_jobs.id when a legacy-prefixed row was found. */
  inputIdToResolvedId?: Record<string, string>;
}

export type RawJobRowPayload = ReturnType<typeof toRawJobRow>;
export type RawJobLineageRowPayload = RawJobRowPayload & { content_hash: string };

interface ResolvedJob {
  id: string;
  job: RawJob;
}

interface ChunkPersistenceResult {
  error: string | null;
  outcomes: RawJobUpsertRowOutcome[];
  missingIds: string[];
}

export function isRawJobLineageEnabled(
  value: string | undefined = process.env.RAW_JOB_LINEAGE_ENABLED,
): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return true;
  return !LINEAGE_DISABLED_VALUES.has(normalized);
}

function toRawJobRow(j: RawJob, id: string) {
  return {
    id,
    title: j.title,
    company: j.company,
    location: j.location,
    country: j.country,
    country_flag: j.country_flag,
    url: j.url,
    description: j.description,
    posted_at: j.posted_at,
    fetched_at: j.fetched_at,
    date_unknown: j.date_unknown,
    is_remote: j.is_remote,
    salary: j.salary,
    mode: j.mode,
    visa_sponsorship: j.visa_sponsorship,
    source_name: j.source_name,
    ats_type: j.ats_type,
    created_at: j.created_at,
    source_location: j.source_location ?? j.location,
    country_code: j.country_code ?? null,
    city: j.city ?? null,
    workplace_type: j.workplace_type ?? "unknown",
    employment_types: j.employment_types ?? [],
    work_authorization_status: resolveWorkAuthorizationStatus(j),
    work_authorization_evidence: j.work_authorization_evidence ?? null,
    language_requirements: j.language_requirements ?? [],
    language_evidence: j.language_evidence ?? null,
    source_country_code: j.source_country_code ?? null,
  };
}

function toLineageRawJobRow(j: RawJob, id: string): RawJobLineageRowPayload {
  return { ...toRawJobRow(j, id), content_hash: computeRawJobContentHash(j) };
}

function toLegacyRawJobRow(j: RawJob, id: string) {
  const { created_at: omittedCreatedAt, ...row } = toRawJobRow(j, id);
  void omittedCreatedAt;
  return row;
}

function dedupeById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

function uniqueIds(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

/**
 * IDs written before the canonical-ID rollout included a pipeline prefix.
 * Look for every possible historical spelling of the provider ID before an
 * upsert so deploying the writer before the one-time rekey cannot duplicate
 * a posting already in raw_jobs.
 */
function transitionCandidateIds(job: RawJob): string[] {
  if (!job.source_id?.trim()) return [];

  const providerId = job.source_id.trim();
  const withoutPrefix = providerId.replace(LEGACY_PIPELINE_PREFIX, "");
  return Array.from(
    new Set([
      job.id,
      providerId,
      withoutPrefix,
      ...LEGACY_PIPELINE_NAMES.map((mode) => `${mode}_${withoutPrefix}`),
    ]),
  );
}

const MAX_LOOKUP_QUERY_CHARS = 5600;

/**
 * Splits lookup ids into requests whose encoded `.in()` list stays under
 * MAX_LOOKUP_QUERY_CHARS. Provider ids vary in length (legacy ids, hashes,
 * slug-derived board ids), so a fixed count overflows the PostgREST GET URL
 * for long ids while wasting round-trips for short ones.
 */
function chunkLookupIds(ids: string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const id of ids) {
    const size = encodeURIComponent(id).length + 4;
    if (current.length > 0 && chars + size > MAX_LOOKUP_QUERY_CHARS) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(id);
    chars += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function findExistingTransitionIds(
  db: AdminDb,
  jobs: RawJob[],
): Promise<{ ids: Set<string>; error: string | null }> {
  const candidateIds = Array.from(new Set(jobs.flatMap(transitionCandidateIds)));
  if (candidateIds.length === 0) return { ids: new Set(), error: null };

  const ids = new Set<string>();
  for (const chunk of chunkLookupIds(candidateIds)) {
    const { data, error } = await db.from("raw_jobs").select("id").in("id", chunk);

    if (error) return { ids, error: error.message };
    for (const row of data ?? []) ids.add(row.id);
  }

  return { ids, error: null };
}

function resolvedJobId(job: RawJob, existingIds: Set<string>): string {
  return transitionCandidateIds(job).find((candidate) => existingIds.has(candidate)) ?? job.id;
}

function isUpsertOutcome(value: unknown): value is RawJobUpsertOutcome {
  return value === "inserted" || value === "changed" || value === "unchanged";
}

function parseOutcomeRow(value: unknown): RawJobUpsertRowOutcome | null {
  if (typeof value !== "object" || value === null) return null;
  if (!("job_id" in value) || !("outcome" in value)) return null;
  const jobId = value.job_id;
  const outcome = value.outcome;
  if (typeof jobId !== "string" || !isUpsertOutcome(outcome)) return null;
  return { id: jobId, outcome };
}

function parseOutcomeRows(data: unknown): RawJobUpsertRowOutcome[] {
  if (!Array.isArray(data)) return [];
  const parsed: RawJobUpsertRowOutcome[] = [];
  for (const row of data) {
    const outcome = parseOutcomeRow(row);
    if (outcome) parsed.push(outcome);
  }
  return parsed;
}

async function persistLineageChunk(
  db: AdminDb,
  chunk: ResolvedJob[],
  runId: string | undefined,
): Promise<ChunkPersistenceResult> {
  const rows: Json[] = chunk.map(({ job, id }) => toLineageRawJobRow(job, id));
  const args: { p_rows: Json; p_run_id?: string } = { p_rows: rows };
  if (runId) args.p_run_id = runId;
  const { data, error } = await db.rpc("jr_upsert_raw_jobs", args);

  if (error) {
    return {
      error: error.message,
      outcomes: [],
      missingIds: chunk.map(({ id }) => id),
    };
  }

  const outcomes = parseOutcomeRows(data);
  const outcomeIds = new Set(outcomes.map((row) => row.id));
  const missingIds = chunk.map(({ id }) => id).filter((id) => !outcomeIds.has(id));
  return { error: null, outcomes, missingIds };
}

async function persistLegacyChunk(
  db: AdminDb,
  chunk: ResolvedJob[],
): Promise<ChunkPersistenceResult> {
  const rows = chunk.map(({ job, id }) => toLegacyRawJobRow(job, id));
  const { error } = await db.from("raw_jobs").upsert(rows, {
    onConflict: "id",
    ignoreDuplicates: false,
  });

  if (error) {
    return {
      error: error.message,
      outcomes: [],
      missingIds: chunk.map(({ id }) => id),
    };
  }
  return { error: null, outcomes: [], missingIds: [] };
}

/**
 * Persists jobs through the atomic lineage RPC and reports row-level outcomes
 * plus canonical ids left unpersisted by failed chunks. When
 * RAW_JOB_LINEAGE_ENABLED is disabled, the plain upsert path runs with empty
 * outcomes.
 */
export async function upsertRawJobsWithOutcomes(
  db: AdminDb,
  jobs: RawJob[],
  options: RawJobUpsertOptions = {},
): Promise<RawJobUpsertReport> {
  const lineageEnabled = isRawJobLineageEnabled();
  if (jobs.length === 0) {
    return { errors: [], outcomes: [], nonPersistedIds: [], lineageEnabled };
  }

  const errors: string[] = [];
  const outcomes: RawJobUpsertRowOutcome[] = [];
  const nonPersistedIds: string[] = [];

  const transition = await findExistingTransitionIds(db, jobs);
  if (transition.error) {
    return {
      errors: [`Skipped raw-job upsert because the legacy ID lookup failed: ${transition.error}`],
      outcomes,
      nonPersistedIds: uniqueIds(jobs.map((job) => job.id)),
      lineageEnabled,
    };
  }

  const inputIdToResolvedId: Record<string, string> = {};
  const resolved: ResolvedJob[] = jobs.map((job) => {
    const id = resolvedJobId(job, transition.ids);
    inputIdToResolvedId[job.id] = id;
    return { id, job };
  });
  const runId = options.runId?.trim() || undefined;

  for (let i = 0; i < resolved.length; i += CHUNK_SIZE) {
    const chunk = dedupeById(resolved.slice(i, i + CHUNK_SIZE));
    const persisted = lineageEnabled
      ? await persistLineageChunk(db, chunk, runId)
      : await persistLegacyChunk(db, chunk);

    if (persisted.error) {
      errors.push(`Upsert chunk ${i}-${i + CHUNK_SIZE}: ${persisted.error}`);
      nonPersistedIds.push(...persisted.missingIds);
      continue;
    }

    outcomes.push(...persisted.outcomes);
    if (persisted.missingIds.length > 0) {
      errors.push(
        `Upsert chunk ${i}-${i + CHUNK_SIZE}: database returned no lineage outcome for ${persisted.missingIds.length} row(s)`,
      );
      nonPersistedIds.push(...persisted.missingIds);
    }
  }

  return { errors, outcomes, nonPersistedIds, lineageEnabled, inputIdToResolvedId };
}

/**
 * Upserts all fetched jobs into public.raw_jobs in chunks of CHUNK_SIZE.
 * The lineage RPC handles atomic insert/update conflict semantics per row;
 * RAW_JOB_LINEAGE_ENABLED=false runs the plain upsert path while preserving
 * existing created_at. Returns one error string per chunk that failed.
 */
export async function upsertRawJobs(
  db: AdminDb,
  jobs: RawJob[],
  options: RawJobUpsertOptions = {},
): Promise<string[]> {
  const report = await upsertRawJobsWithOutcomes(db, jobs, options);
  return report.errors;
}
