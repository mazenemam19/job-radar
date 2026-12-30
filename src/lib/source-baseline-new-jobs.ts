import { getStudentEvidence, normalizeCountryCode } from "./student-attribution";
import type { SourceBaselinePostingFact } from "./source-baseline-report-types";
import type { SourceFetchAttemptRecord } from "./cron/source-fetch-attempt-types";

export interface AttemptNewResolution {
  confirmedCount: number;
  confirmedDeCount: number;
  confirmedStudentCount: number;
  confirmedDeStudentCount: number;
  legacyExcludedCount: number;
  unresolvedCount: number;
  duplicateCount: number;
}

export interface NewJobResolutionResult {
  perAttempt: AttemptNewResolution[];
  confirmedPostings: SourceBaselinePostingFact[];
  legacyBasisCount: number;
  nullFirstSeenCount: number;
  missingPostingCount: number;
}

type NewJobOutcome =
  | { kind: "confirmed"; posting: SourceBaselinePostingFact }
  | { kind: "legacy_basis" }
  | { kind: "null_first_seen" }
  | { kind: "missing" };

function emptyResolution(): AttemptNewResolution {
  return {
    confirmedCount: 0,
    confirmedDeCount: 0,
    confirmedStudentCount: 0,
    confirmedDeStudentCount: 0,
    legacyExcludedCount: 0,
    unresolvedCount: 0,
    duplicateCount: 0,
  };
}

export function postingCompare(
  left: SourceBaselinePostingFact,
  right: SourceBaselinePostingFact,
): number {
  if (left.jobId !== right.jobId) return left.jobId < right.jobId ? -1 : 1;
  if (left.firstSeenBasis !== right.firstSeenBasis) {
    return left.firstSeenBasis < right.firstSeenBasis ? -1 : 1;
  }
  return (left.firstSeenAt ?? "").localeCompare(right.firstSeenAt ?? "");
}

function resolveNewJobOutcome(
  jobId: string,
  postings: Map<string, SourceBaselinePostingFact>,
): NewJobOutcome {
  const posting = postings.get(jobId);
  if (!posting) return { kind: "missing" };
  if (posting.firstSeenBasis !== "observed") return { kind: "legacy_basis" };
  if (posting.firstSeenAt === null || !Number.isFinite(Date.parse(posting.firstSeenAt))) {
    return { kind: "null_first_seen" };
  }
  return { kind: "confirmed", posting };
}

function addConfirmedFacets(
  resolution: AttemptNewResolution,
  posting: SourceBaselinePostingFact,
): void {
  resolution.confirmedCount += 1;
  const isDe = normalizeCountryCode(posting.countryCode) === "DE";
  const isStudent = getStudentEvidence({
    employment_types: posting.employmentTypes,
    title: posting.title,
    description: posting.description,
  }).taggedWorkingStudent;
  if (isDe) resolution.confirmedDeCount += 1;
  if (isStudent) resolution.confirmedStudentCount += 1;
  if (isDe && isStudent) resolution.confirmedDeStudentCount += 1;
}

function recordOutcome(
  resolution: AttemptNewResolution,
  outcome: NewJobOutcome,
  confirmedPostings: SourceBaselinePostingFact[],
  counts: { legacyBasisCount: number; nullFirstSeenCount: number; missingPostingCount: number },
): void {
  if (outcome.kind === "confirmed") {
    addConfirmedFacets(resolution, outcome.posting);
    confirmedPostings.push(outcome.posting);
    return;
  }
  if (outcome.kind === "missing") {
    resolution.unresolvedCount += 1;
    counts.missingPostingCount += 1;
    return;
  }
  resolution.legacyExcludedCount += 1;
  if (outcome.kind === "legacy_basis") counts.legacyBasisCount += 1;
  else counts.nullFirstSeenCount += 1;
}

export function resolveNewJobs(
  attempts: SourceFetchAttemptRecord[],
  postings: Map<string, SourceBaselinePostingFact>,
): NewJobResolutionResult {
  const perAttempt = attempts.map(() => emptyResolution());
  const confirmedPostings: SourceBaselinePostingFact[] = [];
  const seenJobIds = new Set<string>();
  const counts = { legacyBasisCount: 0, nullFirstSeenCount: 0, missingPostingCount: 0 };

  attempts.forEach((attempt, attemptIndex) => {
    const resolution = perAttempt[attemptIndex];
    for (const jobId of attempt.newJobIds) {
      if (seenJobIds.has(jobId)) {
        resolution.duplicateCount += 1;
        continue;
      }
      seenJobIds.add(jobId);
      recordOutcome(resolution, resolveNewJobOutcome(jobId, postings), confirmedPostings, counts);
    }
  });

  return { perAttempt, confirmedPostings, ...counts };
}
