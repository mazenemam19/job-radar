import { normalizeCountryCode } from "../search-profile";
import { getStudentEvidence } from "../student-attribution";
import type { RawJob } from "../types";
import type { RawJobUpsertOutcome, RawJobUpsertReport } from "./upsert-raw-jobs";
import type {
  SourceFetchAttemptDraft,
  SourceFetchAttemptRecord,
  SourceFetchAttemptState,
} from "./source-fetch-attempt-types";

interface PersistenceContext {
  outcomeById: Map<string, RawJobUpsertOutcome>;
  nonPersistedIds: Set<string>;
  inputIdToResolvedId: Map<string, string>;
  ownerByJobId: Map<string, number>;
  lineageEnabled: boolean;
}

interface PostingFacets {
  isDe: boolean;
  isStudent: boolean;
}

function classifyNewPostingFacets(
  job: Pick<RawJob, "country_code" | "employment_types" | "title" | "description">,
): PostingFacets {
  return {
    isDe: normalizeCountryCode(job.country_code) === "DE",
    isStudent: getStudentEvidence(job).taggedWorkingStudent,
  };
}

function dedupeJobsById(jobs: RawJob[]): RawJob[] {
  const seen = new Set<string>();
  const unique: RawJob[] = [];
  for (const job of jobs) {
    if (seen.has(job.id)) continue;
    seen.add(job.id);
    unique.push(job);
  }
  return unique;
}

function baseRecord(attempt: SourceFetchAttemptDraft): SourceFetchAttemptRecord {
  const telemetry = attempt.requestTelemetry;
  return {
    runId: attempt.runId,
    trigger: attempt.trigger,
    companyId: attempt.companyId,
    companyName: attempt.companyName,
    atsType: attempt.atsType,
    slug: attempt.slug,
    mode: attempt.mode,
    state: attempt.state,
    selectedAt: attempt.selectedAt,
    startedAt: attempt.startedAt,
    completedAt: attempt.completedAt,
    durationMs: attempt.durationMs,
    errorClass: attempt.errorClass,
    errorMessage: attempt.errorMessage,
    cooldownBlocked: attempt.cooldownBlocked,
    budgetExceeded: attempt.budgetExceeded,
    providerRawCount: attempt.providerRawCount,
    normalizedCount: attempt.normalizedCount,
    validEmptyCount: attempt.validEmptyCount,
    requestAttempts: telemetry.requestAttempts,
    initialRequestCount: telemetry.initialRequestCount,
    retryCount: telemetry.retryCount,
    retryAfter429Count: telemetry.retryAfter429Count,
    listRequestCount: telemetry.listRequestCount,
    pageRequestCount: telemetry.pageRequestCount,
    detailRequestCount: telemetry.detailRequestCount,
    cacheHitDetailCount: telemetry.cacheHitDetailCount,
    requestDurationMs: telemetry.requestDurationMs,
    statusClassCounts: { ...telemetry.statusClassCounts },
    persistedCount: 0,
    upsertFailureCount: 0,
    lineageEnabled: true,
    newCount: 0,
    changedCount: 0,
    unchangedCount: 0,
    newDeCount: 0,
    newStudentCount: 0,
    newDeStudentCount: 0,
    partialPersist: false,
    newJobIds: [],
    unpersistedJobIds: [],
  };
}

function recordNewJob(record: SourceFetchAttemptRecord, job: RawJob): void {
  record.newCount += 1;
  record.newJobIds.push(job.id);
  const facets = classifyNewPostingFacets(job);
  if (facets.isDe) record.newDeCount += 1;
  if (facets.isStudent) record.newStudentCount += 1;
  if (facets.isDe && facets.isStudent) record.newDeStudentCount += 1;
}

function recordPersistedOutcome(
  record: SourceFetchAttemptRecord,
  job: RawJob,
  outcome: RawJobUpsertOutcome,
  isOwner: boolean,
): void {
  record.persistedCount += 1;
  if (!isOwner) {
    record.unchangedCount += 1;
    return;
  }
  if (outcome === "inserted") recordNewJob(record, job);
  else if (outcome === "changed") record.changedCount += 1;
  else record.unchangedCount += 1;
}

function applyLineagePersistence(
  record: SourceFetchAttemptRecord,
  jobs: RawJob[],
  attemptIndex: number,
  context: PersistenceContext,
): void {
  for (const job of jobs) {
    const resolvedId = context.inputIdToResolvedId.get(job.id) ?? job.id;
    const outcome = context.outcomeById.get(resolvedId);
    if (!outcome || context.nonPersistedIds.has(resolvedId)) {
      record.unpersistedJobIds.push(job.id);
      continue;
    }
    const isOwner = context.ownerByJobId.get(job.id) === attemptIndex;
    recordPersistedOutcome(record, job, outcome, isOwner);
  }
}

function applyLegacyPersistence(
  record: SourceFetchAttemptRecord,
  jobs: RawJob[],
  context: PersistenceContext,
): void {
  for (const job of jobs) {
    const resolvedId = context.inputIdToResolvedId.get(job.id) ?? job.id;
    if (context.nonPersistedIds.has(resolvedId)) {
      record.unpersistedJobIds.push(job.id);
      continue;
    }
    record.persistedCount += 1;
  }
}

function finalizeSucceededAttempt(
  record: SourceFetchAttemptRecord,
  attempt: SourceFetchAttemptDraft,
  attemptIndex: number,
  context: PersistenceContext,
): void {
  const jobs = dedupeJobsById(attempt.jobs);
  if (context.lineageEnabled) applyLineagePersistence(record, jobs, attemptIndex, context);
  else applyLegacyPersistence(record, jobs, context);

  record.upsertFailureCount = record.unpersistedJobIds.length;
  record.lineageEnabled = context.lineageEnabled;
  record.partialPersist = record.upsertFailureCount > 0 && record.persistedCount > 0;
  const nextState: SourceFetchAttemptState =
    record.upsertFailureCount > 0 ? "persist-failed" : "succeeded";
  record.state = nextState;
}

function buildOwnerByJobId(attempts: SourceFetchAttemptDraft[]): Map<string, number> {
  const owners = new Map<string, number>();
  attempts.forEach((attempt, index) => {
    if (attempt.state !== "succeeded") return;
    for (const job of attempt.jobs) {
      if (!owners.has(job.id)) owners.set(job.id, index);
    }
  });
  return owners;
}

function mergeOutcome(
  existing: RawJobUpsertOutcome | undefined,
  next: RawJobUpsertOutcome,
): RawJobUpsertOutcome {
  if (!existing) return next;
  if (existing === "inserted" || next === "inserted") return "inserted";
  if (existing === "changed" || next === "changed") return "changed";
  return "unchanged";
}

function outcomeMapForReport(report: RawJobUpsertReport): Map<string, RawJobUpsertOutcome> {
  const byId = new Map<string, RawJobUpsertOutcome>();
  for (const row of report.outcomes) {
    byId.set(row.id, mergeOutcome(byId.get(row.id), row.outcome));
  }
  return byId;
}

export function finalizeSourceFetchAttempts(
  attempts: SourceFetchAttemptDraft[],
  report: RawJobUpsertReport,
): SourceFetchAttemptRecord[] {
  const context: PersistenceContext = {
    outcomeById: outcomeMapForReport(report),
    nonPersistedIds: new Set(report.nonPersistedIds),
    inputIdToResolvedId: new Map(Object.entries(report.inputIdToResolvedId ?? {})),
    ownerByJobId: buildOwnerByJobId(attempts),
    lineageEnabled: report.lineageEnabled,
  };

  return attempts.map((attempt, index) => {
    const record = baseRecord(attempt);
    record.lineageEnabled = report.lineageEnabled;
    if (attempt.state === "succeeded") {
      finalizeSucceededAttempt(record, attempt, index, context);
    }
    return record;
  });
}
