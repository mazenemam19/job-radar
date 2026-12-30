import { WORKING_STUDENT_EVIDENCE_CATEGORIES } from "./employment-evidence";
import { passesQuickTextCandidate } from "./quick-text-match";
import { passesGlobalModeGate, passesSettingsGate } from "./scoring";
import { normalizeCountryCode } from "./search-profile";
import { evaluateCohortAttribution } from "./student-attribution-cohort";
import { isEffectiveFresh } from "./student-attribution-report";
import { sortNumberRecord } from "./arbeitnow-evaluation-utils";
import { canonicalCityForJob, isErlangenNurembergCity } from "./arbeitnow-evaluation-regions";
import {
  buildPreGeminiBreakdown,
  evaluateGeminiStage,
  scorePassedJobs,
} from "./arbeitnow-evaluation-outcomes";
import type {
  ArbeitnowJobEvidence,
  ArbeitnowProfileEvaluation,
  ArbeitnowStage,
  ArbeitnowStageBreakdowns,
  ArbeitnowStageKey,
} from "./arbeitnow-evaluation-types";
import type { GeminiReportInput } from "./student-attribution-report";
import type { JobMode, JobSearchProfile, RawJob, ResolvedSettings, ScoredJob } from "./types";

export interface ProfilePipelineResult {
  profile: ArbeitnowProfileEvaluation;
  preGeminiJobs: RawJob[];
  displayedJobs: ScoredJob[];
  effectiveFreshJobs: RawJob[];
}

export function passesWorkplaceFilter(
  job: Pick<RawJob, "workplace_type">,
  profile: JobSearchProfile | undefined,
): boolean {
  const selected = profile?.workplace_types ?? [];
  if (selected.length === 0) return true;
  const workplace = job.workplace_type ?? "unknown";
  return workplace === "unknown" || selected.includes(workplace);
}

export function passesEmploymentFilter(
  job: Pick<RawJob, "employment_types">,
  profile: JobSearchProfile | undefined,
): boolean {
  const selected = profile?.employment_types ?? [];
  if (selected.length === 0) return true;
  const types = job.employment_types ?? [];
  if (types.length === 0) return true;
  return types.some((type) => selected.includes(type));
}

export function passesSourceCountryFilter(
  job: Pick<RawJob, "source_country_code">,
  profile: JobSearchProfile | undefined,
): boolean {
  const exclusions = (profile?.source_country_exclusions ?? []).map((code) => code.toUpperCase());
  if (exclusions.length === 0) return true;
  if (!job.source_country_code) return true;
  return !exclusions.includes(job.source_country_code.toUpperCase());
}

export function enabledModes(settings: ResolvedSettings): JobMode[] {
  const modes: JobMode[] = [];
  if (settings.pipeline_local) modes.push("local");
  if (settings.pipeline_global) modes.push("global");
  return modes;
}

export function passesModeFilter(job: Pick<RawJob, "mode">, settings: ResolvedSettings): boolean {
  return (
    (job.mode === "local" && settings.pipeline_local) ||
    (job.mode === "global" && settings.pipeline_global)
  );
}

function preferredCountryMatches(
  jobCountry: string,
  location: JobSearchProfile["locations"][number],
): boolean {
  const rawPreferred = (location.country_code ?? "").trim().toUpperCase();
  const preferredCode = rawPreferred === "UK" ? "GB" : rawPreferred;
  return preferredCode === jobCountry;
}

function preferredCityMatches(
  jobCity: string,
  location: JobSearchProfile["locations"][number],
): boolean {
  const jobCityNormalized = jobCity.trim().toLowerCase();
  return (location.cities ?? []).some(
    (candidate) => candidate.trim().toLowerCase() === jobCityNormalized,
  );
}

function preferredLocationMatches(
  jobCountry: string,
  jobCity: string | null,
  workplace: string,
  location: JobSearchProfile["locations"][number],
): boolean {
  if (!preferredCountryMatches(jobCountry, location)) return false;
  if (jobCity === null) return true;
  if (preferredCityMatches(jobCity, location)) return true;
  if (workplace === "remote" && location.remote_countrywide) return true;
  return (workplace === "on_site" || workplace === "hybrid") && location.country_wide;
}

export function passesLocationFilter(
  job: Pick<RawJob, "country_code" | "city" | "workplace_type">,
  profile: JobSearchProfile | undefined,
): boolean {
  const locations = profile?.locations ?? [];
  if (locations.length === 0) return true;
  if (job.country_code === null || job.country_code === undefined) return true;
  const jobCountry = job.country_code.trim().toUpperCase();
  const jobCity = job.city ?? null;
  const workplace = job.workplace_type ?? "unknown";
  return locations.some((location) =>
    preferredLocationMatches(jobCountry, jobCity, workplace, location),
  );
}

function requiredTerms(settings: ResolvedSettings): string[] {
  return settings.required_keywords.length > 0
    ? settings.required_keywords
    : settings.expert_skills;
}

function skillTerms(settings: ResolvedSettings): string[] {
  return [...settings.expert_skills, ...settings.secondary_skills];
}

function emptyStageBreakdown(): ArbeitnowStageBreakdowns {
  return {
    byWorkingStudentEvidence: Object.fromEntries(
      WORKING_STUDENT_EVIDENCE_CATEGORIES.map((category) => [category, 0]),
    ) as Record<(typeof WORKING_STUDENT_EVIDENCE_CATEGORIES)[number], number>,
    byCountry: {},
    erlangenNurembergResolvedDe: 0,
    titleExplicitStudentRoles: 0,
    providerStoredTagPresumedStudentRoles: 0,
    uncertainBodyStudentLabels: 0,
    broadInternshipsOrPartTimeWithoutConfidentStudentEvidence: 0,
  };
}

function addEvidenceBreakdown(
  breakdown: ArbeitnowStageBreakdowns,
  evidence: ArbeitnowJobEvidence,
): void {
  breakdown.byWorkingStudentEvidence[evidence.category]++;
  if (evidence.exclusiveCategory === "title_explicit_student") {
    breakdown.titleExplicitStudentRoles++;
  } else if (evidence.exclusiveCategory === "provider_presumed_student") {
    breakdown.providerStoredTagPresumedStudentRoles++;
  } else if (evidence.exclusiveCategory === "uncertain_body_student") {
    breakdown.uncertainBodyStudentLabels++;
  } else if (evidence.exclusiveCategory === "broad_internship_part_time") {
    breakdown.broadInternshipsOrPartTimeWithoutConfidentStudentEvidence++;
  }
}

function addCountryBreakdown(breakdown: ArbeitnowStageBreakdowns, job: RawJob): void {
  const countryCode = normalizeCountryCode(job.country_code);
  const key = countryCode ?? "unresolved";
  breakdown.byCountry[key] = (breakdown.byCountry[key] ?? 0) + 1;
  if (countryCode === "DE" && isErlangenNurembergCity(canonicalCityForJob(job))) {
    breakdown.erlangenNurembergResolvedDe++;
  }
}

export function buildStageBreakdowns(
  jobs: readonly RawJob[],
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
): ArbeitnowStageBreakdowns {
  const breakdown = emptyStageBreakdown();
  for (const job of jobs) {
    const evidence = evidenceMap.get(job.id);
    if (evidence) addEvidenceBreakdown(breakdown, evidence);
    addCountryBreakdown(breakdown, job);
  }
  return {
    ...breakdown,
    byWorkingStudentEvidence: sortNumberRecord(
      breakdown.byWorkingStudentEvidence,
    ) as ArbeitnowStageBreakdowns["byWorkingStudentEvidence"],
    byCountry: sortNumberRecord(breakdown.byCountry),
  };
}

function makeStage(
  key: ArbeitnowStageKey,
  jobs: readonly RawJob[] | null,
  previousCount: number | null,
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
  unknownReason: string | null = null,
): ArbeitnowStage {
  if (jobs === null) {
    return { key, count: null, deltaFromPrevious: null, breakdowns: null, unknownReason };
  }
  return {
    key,
    count: jobs.length,
    deltaFromPrevious: previousCount === null ? null : jobs.length - previousCount,
    breakdowns: buildStageBreakdowns(jobs, evidenceMap),
    unknownReason: null,
  };
}

function intermediateStageJobs(
  effectiveFreshJobs: readonly RawJob[],
  settings: ResolvedSettings,
): Array<[ArbeitnowStageKey, RawJob[]]> {
  const workplace = effectiveFreshJobs.filter((job) =>
    passesWorkplaceFilter(job, settings.search_profile),
  );
  const employment = workplace.filter((job) =>
    passesEmploymentFilter(job, settings.search_profile),
  );
  const sourceCountry = employment.filter((job) =>
    passesSourceCountryFilter(job, settings.search_profile),
  );
  const location = sourceCountry.filter((job) =>
    passesLocationFilter(job, settings.search_profile),
  );
  const quick = location.filter((job) =>
    passesQuickTextCandidate(job, requiredTerms(settings), skillTerms(settings)),
  );
  const settingsJobs = quick.filter((job) => passesSettingsGate(job, settings));
  const globalJobs = settingsJobs.filter((job) => passesGlobalModeGate(job, settings));
  return [
    ["after_workplace_filter", workplace],
    ["after_employment_filter", employment],
    ["after_source_country_filter", sourceCountry],
    ["after_location_filter", location],
    ["quick_text", quick],
    ["after_settings_filter", settingsJobs],
    ["after_global_mode", globalJobs],
  ];
}

interface StageInput {
  key: ArbeitnowStageKey;
  jobs: readonly RawJob[] | null;
  unknownReason: string | null;
}

export function evaluateProfilePipeline(
  label: string,
  settings: ResolvedSettings,
  gemini: GeminiReportInput | undefined,
  windowJobs: readonly RawJob[],
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
  windowEndMs: number,
): ProfilePipelineResult {
  const effectiveFreshJobs = windowJobs
    .filter((job) => passesModeFilter(job, settings))
    .filter((job) => isEffectiveFresh(job, windowEndMs, settings.job_age_days));
  const intermediate = intermediateStageJobs(effectiveFreshJobs, settings);
  const preGeminiJobs = intermediate[intermediate.length - 1][1];
  const locationJobs = intermediate[3][1];
  const geminiEvaluation = evaluateGeminiStage(preGeminiJobs, gemini);
  const scored = scorePassedJobs(
    geminiEvaluation.passedJobs,
    geminiEvaluation.decisions,
    settings,
    windowEndMs,
  );
  const inputs: StageInput[] = [
    { key: "fetched_window", jobs: windowJobs, unknownReason: null },
    { key: "effective_fresh", jobs: effectiveFreshJobs, unknownReason: null },
    ...intermediate.map(([key, jobs]) => ({ key, jobs, unknownReason: null })),
    { key: "pre_gemini", jobs: preGeminiJobs, unknownReason: null },
    {
      key: "gemini_cached",
      jobs: geminiEvaluation.passedJobs,
      unknownReason: geminiEvaluation.summary.unknownReason,
    },
    {
      key: "scored",
      jobs: scored.scoredJobs,
      unknownReason: scored.scoredJobs === null ? geminiEvaluation.summary.unknownReason : null,
    },
    {
      key: "displayed",
      jobs: scored.displayedJobs,
      unknownReason: scored.displayedJobs === null ? geminiEvaluation.summary.unknownReason : null,
    },
  ];
  const stages: ArbeitnowStage[] = [];
  let previousCount: number | null = null;
  for (const input of inputs) {
    const stage = makeStage(input.key, input.jobs, previousCount, evidenceMap, input.unknownReason);
    stages.push(stage);
    if (stage.count !== null) previousCount = stage.count;
  }
  return {
    profile: {
      label,
      targetCountryCode: "DE",
      stages,
      attribution: evaluateCohortAttribution(locationJobs, settings, { targetCountryCode: "DE" }),
      preGemini: buildPreGeminiBreakdown(preGeminiJobs, evidenceMap),
      gemini: geminiEvaluation.summary,
      scoredCount: scored.scoredJobs?.length ?? null,
      displayedCount: scored.displayedJobs?.length ?? null,
    },
    preGeminiJobs: [...preGeminiJobs],
    displayedJobs: scored.displayedJobs ?? [],
    effectiveFreshJobs: [...effectiveFreshJobs],
  };
}
