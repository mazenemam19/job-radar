import { normalizeCountryCode } from "./search-profile";
import { buildExactKeyParts } from "./arbeitnow-evaluation-duplicates";
import { extractArbeitnowSlug } from "./arbeitnow-evaluation-enumeration";
import { canonicalCityForJob } from "./arbeitnow-evaluation-regions";
import type {
  ArbeitnowJobEvidence,
  ArbeitnowProfileEvaluation,
} from "./arbeitnow-evaluation-types";
import type {
  ArbeitnowCandidateSummary,
  ArbeitnowDecisionSummary,
  ArbeitnowFractionEntry,
} from "./arbeitnow-evaluation-report-types";
import type { RawJob } from "./types";

export interface FractionBases {
  fetchedCount: number;
  effectiveFreshCount: number;
  resolvedDeCount: number;
}

function fraction(count: number, denominator: number): number | null {
  return denominator > 0 ? count / denominator : null;
}

function fractionEntry(
  count: number,
  bases: FractionBases,
  allowed: { effectiveFresh?: boolean; resolvedDe?: boolean },
): ArbeitnowFractionEntry {
  return {
    count,
    ofFetched: fraction(count, bases.fetchedCount),
    ofEffectiveFresh: allowed.effectiveFresh ? fraction(count, bases.effectiveFreshCount) : null,
    ofResolvedDe: allowed.resolvedDe ? fraction(count, bases.resolvedDeCount) : null,
  };
}

export function buildFractionEntry(count: number, bases: FractionBases): ArbeitnowFractionEntry {
  return fractionEntry(count, bases, {});
}

export function buildFractions(input: {
  bases: FractionBases;
  uniqueSlugs: number;
  regionalResolvedDe: number;
  evidenceCounts: {
    titleExplicit: number;
    providerPresumed: number;
    uncertainBody: number;
    broadInternships: number;
  };
  primaryProfile: ArbeitnowProfileEvaluation;
}): Record<string, ArbeitnowFractionEntry> {
  const { bases, primaryProfile } = input;
  return {
    uniqueSlugs: fractionEntry(input.uniqueSlugs, bases, {}),
    effectiveFresh: fractionEntry(bases.effectiveFreshCount, bases, { effectiveFresh: true }),
    resolvedDe: fractionEntry(bases.resolvedDeCount, bases, { resolvedDe: true }),
    regionalResolvedDe: fractionEntry(input.regionalResolvedDe, bases, { resolvedDe: true }),
    titleExplicitStudentRoles: fractionEntry(input.evidenceCounts.titleExplicit, bases, {}),
    providerPresumedStudentRoles: fractionEntry(input.evidenceCounts.providerPresumed, bases, {}),
    uncertainBodyStudentLabels: fractionEntry(input.evidenceCounts.uncertainBody, bases, {}),
    broadInternshipsOrPartTime: fractionEntry(input.evidenceCounts.broadInternships, bases, {}),
    profileCompatiblePreGemini: fractionEntry(primaryProfile.preGemini.total, bases, {
      effectiveFresh: true,
    }),
    confirmedDeStudentCompatiblePreGemini: fractionEntry(
      primaryProfile.preGemini.confirmedDeStudentCompatible,
      bases,
      { effectiveFresh: true, resolvedDe: true },
    ),
    confirmedDeNonStudentPreGemini: fractionEntry(
      primaryProfile.preGemini.confirmedDeNonStudent,
      bases,
      { effectiveFresh: true, resolvedDe: true },
    ),
  };
}

function distinctKeyCount(jobs: readonly RawJob[]): number {
  const keys = new Set<string>();
  for (const job of jobs) {
    const parts = buildExactKeyParts(job);
    if (parts) keys.add(parts.exactKey);
  }
  return keys.size;
}

function toCandidateSummary(
  job: RawJob,
  evidence: ArbeitnowJobEvidence | undefined,
): ArbeitnowCandidateSummary {
  return {
    jobId: job.id,
    slug: extractArbeitnowSlug(job),
    title: job.title,
    company: job.company,
    canonicalCity: canonicalCityForJob(job),
    evidenceCategory: evidence?.category ?? "none",
  };
}

function isNonStudentExclusive(evidence: ArbeitnowJobEvidence | undefined): boolean {
  return (
    evidence?.exclusiveCategory === "broad_internship_part_time" ||
    evidence?.exclusiveCategory === "non_student_other"
  );
}

export function buildDecisionSummary(
  primaryProfile: ArbeitnowProfileEvaluation,
  preGeminiJobs: readonly RawJob[],
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
): ArbeitnowDecisionSummary {
  const resolvedDeJobs = preGeminiJobs.filter(
    (job) => normalizeCountryCode(job.country_code) === "DE",
  );
  const studentCompatibleJobs = resolvedDeJobs
    .filter((job) => evidenceMap.get(job.id)?.confidentStudent === true)
    .sort((left, right) => left.id.localeCompare(right.id));
  const candidates = studentCompatibleJobs.map((job) =>
    toCandidateSummary(job, evidenceMap.get(job.id)),
  );
  const distinctSlugs = new Set(
    candidates.map((candidate) => candidate.slug).filter((slug): slug is string => slug !== null),
  );
  const uncertainBodyStudentPreGeminiCount = resolvedDeJobs.filter(
    (job) => evidenceMap.get(job.id)?.exclusiveCategory === "uncertain_body_student",
  ).length;
  const nonStudentJobs = resolvedDeJobs.filter((job) =>
    isNonStudentExclusive(evidenceMap.get(job.id)),
  );
  return {
    primaryProfileLabel: primaryProfile.label,
    confirmedDeStudentCompatiblePreGemini: {
      rawJobCount: studentCompatibleJobs.length,
      distinctSlugCount: distinctSlugs.size,
      distinctExactKeyCount: primaryProfile.preGemini.confirmedDeStudentCompatibleDistinctExactKeys,
      hasAny: studentCompatibleJobs.length > 0,
      candidates,
    },
    uncertainBodyStudentPreGeminiCount,
    nonStudentGermanyFrontendPreGemini: {
      resolvedDePreGeminiCount: primaryProfile.preGemini.resolvedDe,
      nonStudentCount: nonStudentJobs.length,
      broadInternshipPartTimeCount: primaryProfile.preGemini.confirmedDeBroadInternshipPartTime,
      distinctExactKeyCount: distinctKeyCount(nonStudentJobs),
      valueJustification: "owner_decision_required",
    },
    ownerDecision: {
      required: true,
      options: ["continue", "stop_expansion"],
      automatedDecision: null,
    },
    olderOverlapReference: {
      count: 39,
      role: "lower_bound_snapshot_not_merge_target",
    },
  };
}
