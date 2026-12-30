import { mergeJobs, scoreJob } from "./scoring";
import { normalizeCountryCode } from "./search-profile";
import { buildExactKeyParts } from "./arbeitnow-evaluation-duplicates";
import { canonicalCityForJob, isErlangenNurembergCity } from "./arbeitnow-evaluation-regions";
import type {
  ArbeitnowGeminiSummary,
  ArbeitnowJobEvidence,
  ArbeitnowPreGeminiBreakdown,
} from "./arbeitnow-evaluation-types";
import type { GeminiDecisionInput, GeminiReportInput } from "./student-attribution-report";
import type { RawJob, ResolvedSettings, ScoredJob } from "./types";

export interface GeminiEvaluation {
  summary: ArbeitnowGeminiSummary;
  passedJobs: RawJob[] | null;
  decisions: Record<string, GeminiDecisionInput>;
}

function unavailableGemini(missing: number, available = 0, passed = 0): ArbeitnowGeminiSummary {
  return {
    evaluated: false,
    decisionSource: "cached_gemini_reviews_only",
    availableDecisionCount: available,
    missingDecisionCount: missing,
    passedAvailableCount: passed,
    passedDecisionCount: null,
    unknownReason: "cached_gemini_decisions_not_available",
  };
}

export function evaluateGeminiStage(
  preGeminiJobs: readonly RawJob[],
  gemini: GeminiReportInput | undefined,
): GeminiEvaluation {
  const decisions = gemini?.decisions ?? {};
  if (!gemini || gemini.evaluated === false) {
    return {
      summary: unavailableGemini(preGeminiJobs.length),
      passedJobs: null,
      decisions,
    };
  }
  const available = preGeminiJobs.filter((job) => job.id in decisions);
  const passedAvailable = available.filter((job) => decisions[job.id]?.pass === true);
  const missingCount = preGeminiJobs.length - available.length;
  if (missingCount > 0) {
    return {
      summary: {
        ...unavailableGemini(missingCount, available.length, passedAvailable.length),
        unknownReason: `missing_cached_gemini_decisions:${missingCount}`,
      },
      passedJobs: null,
      decisions,
    };
  }
  return {
    summary: {
      evaluated: true,
      decisionSource: "cached_gemini_reviews_only",
      availableDecisionCount: available.length,
      missingDecisionCount: 0,
      passedAvailableCount: passedAvailable.length,
      passedDecisionCount: passedAvailable.length,
      unknownReason: null,
    },
    passedJobs: passedAvailable,
    decisions,
  };
}

export interface ScoredOutcome {
  scoredJobs: ScoredJob[] | null;
  displayedJobs: ScoredJob[] | null;
}

function scoreOneJob(
  job: RawJob,
  decisions: Record<string, GeminiDecisionInput>,
  settings: ResolvedSettings,
  windowEndMs: number,
): ScoredJob | null {
  const decision = decisions[job.id];
  if (!decision) return null;
  const scored = scoreJob(
    job,
    settings,
    true,
    decision.reason ?? null,
    decision.reviewed ?? true,
    decision.quotaExhausted ?? false,
    windowEndMs,
  );
  return scored && scored.total_score > 0 ? scored : null;
}

function displayedJobsFor(merged: readonly ScoredJob[], settings: ResolvedSettings): ScoredJob[] {
  const hasLocationToConfirm = (settings.search_profile?.locations.length ?? 0) > 0;
  return hasLocationToConfirm ? merged.filter((job) => Boolean(job.country_code)) : [...merged];
}

export function scorePassedJobs(
  passedJobs: readonly RawJob[] | null,
  decisions: Record<string, GeminiDecisionInput>,
  settings: ResolvedSettings,
  windowEndMs: number,
): ScoredOutcome {
  if (passedJobs === null) return { scoredJobs: null, displayedJobs: null };
  const positive: ScoredJob[] = [];
  for (const job of passedJobs) {
    const scored = scoreOneJob(job, decisions, settings, windowEndMs);
    if (scored) positive.push(scored);
  }
  const merged = mergeJobs([], positive);
  return { scoredJobs: merged, displayedJobs: displayedJobsFor(merged, settings) };
}

function emptyPreGeminiBreakdown(): ArbeitnowPreGeminiBreakdown {
  return {
    total: 0,
    resolvedDe: 0,
    unresolvedCountry: 0,
    regionalResolvedDe: 0,
    exclusiveCategories: {
      titleExplicitStudent: 0,
      providerPresumedStudent: 0,
      uncertainBodyStudent: 0,
      uncertainAssistantStudent: 0,
      broadInternshipPartTime: 0,
      nonStudentOther: 0,
    },
    confirmedDeStudentCompatible: 0,
    confirmedDeStudentCompatibleDistinctExactKeys: 0,
    confirmedDeNonStudent: 0,
    confirmedDeBroadInternshipPartTime: 0,
  };
}

function addExclusiveCategory(
  breakdown: ArbeitnowPreGeminiBreakdown,
  evidence: ArbeitnowJobEvidence,
): void {
  const categories = breakdown.exclusiveCategories;
  if (evidence.exclusiveCategory === "title_explicit_student") categories.titleExplicitStudent++;
  else if (evidence.exclusiveCategory === "provider_presumed_student") {
    categories.providerPresumedStudent++;
  } else if (evidence.exclusiveCategory === "uncertain_body_student") {
    categories.uncertainBodyStudent++;
  } else if (evidence.exclusiveCategory === "uncertain_assistant_student") {
    categories.uncertainAssistantStudent++;
  } else if (evidence.exclusiveCategory === "broad_internship_part_time") {
    categories.broadInternshipPartTime++;
  } else {
    categories.nonStudentOther++;
  }
}

function addResolvedDeBreakdown(
  breakdown: ArbeitnowPreGeminiBreakdown,
  job: RawJob,
  evidence: ArbeitnowJobEvidence,
  studentExactKeys: Set<string>,
): void {
  if (isErlangenNurembergCity(canonicalCityForJob(job))) breakdown.regionalResolvedDe++;
  if (evidence.confidentStudent) {
    breakdown.confirmedDeStudentCompatible++;
    const parts = buildExactKeyParts(job);
    if (parts) studentExactKeys.add(parts.exactKey);
    return;
  }
  if (
    evidence.exclusiveCategory === "broad_internship_part_time" ||
    evidence.exclusiveCategory === "non_student_other"
  ) {
    breakdown.confirmedDeNonStudent++;
    if (evidence.exclusiveCategory === "broad_internship_part_time") {
      breakdown.confirmedDeBroadInternshipPartTime++;
    }
  }
}

export function buildPreGeminiBreakdown(
  preGeminiJobs: readonly RawJob[],
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
): ArbeitnowPreGeminiBreakdown {
  const breakdown = emptyPreGeminiBreakdown();
  breakdown.total = preGeminiJobs.length;
  const studentExactKeys = new Set<string>();
  for (const job of preGeminiJobs) {
    const evidence = evidenceMap.get(job.id);
    if (!evidence) continue;
    addExclusiveCategory(breakdown, evidence);
    const countryCode = normalizeCountryCode(job.country_code);
    if (countryCode === null) breakdown.unresolvedCountry++;
    if (countryCode !== "DE") continue;
    breakdown.resolvedDe++;
    addResolvedDeBreakdown(breakdown, job, evidence, studentExactKeys);
  }
  breakdown.confirmedDeStudentCompatibleDistinctExactKeys = studentExactKeys.size;
  return breakdown;
}
