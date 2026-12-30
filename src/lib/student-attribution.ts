import { classifyStoredEmploymentEvidence } from "./employment-evidence";
import { getQuickCandidateMatches, normalizeText } from "./quick-text-match";
import {
  getMatchedLevels,
  getMeaningfulKeywordMatches,
  getWholeWordMatches,
  passesBlacklistedLocationsGate,
  passesExcludedKeywordsGate,
  passesGlobalModeGate,
  passesRequiredKeywordsGate,
  passesSeniorityGate,
  passesSkillMatchGate,
} from "./scoring";
import { MATCH_GATE_BITS, MATCH_GATE_ORDER } from "./student-attribution-types";
import type {
  AttributionOptions,
  GateEvaluation,
  JobAttribution,
  LocationOutcome,
  MatchGateId,
  ProfileLocationOutcome,
  StudentEvidenceCategory,
  StudentEvidenceSnapshot,
} from "./student-attribution-types";
import { cityIdentityKey } from "./city-normalization";
import { normalizeCountryCode } from "./search-profile";
import type { JobSearchProfile, RawJob, ResolvedSettings } from "./types";

export * from "./student-attribution-types";
export { normalizeCountryCode };

function getRequiredTerms(settings: ResolvedSettings): string[] {
  return settings.required_keywords.length > 0
    ? settings.required_keywords
    : settings.expert_skills;
}

function getSkillTerms(settings: ResolvedSettings): string[] {
  return [...settings.expert_skills, ...settings.secondary_skills];
}

export function evaluateProfileLocationStage(
  job: Pick<RawJob, "country_code" | "city" | "workplace_type">,
  profile: JobSearchProfile | undefined,
): ProfileLocationOutcome {
  const locations = profile?.locations ?? [];
  if (locations.length === 0) return { applicable: false, passed: true };
  const countryCode = normalizeCountryCode(job.country_code);
  if (!countryCode) return { applicable: true, passed: true };
  const city = job.city ?? null;
  const cityKey = city === null ? null : cityIdentityKey(city);
  const workplace = job.workplace_type ?? "unknown";
  const passed = locations.some((location) => {
    const preferredCode = normalizeCountryCode(location.country_code);
    if (preferredCode !== countryCode) return false;
    if (city === null) return true;
    if (location.cities.some((candidate) => cityIdentityKey(candidate) === cityKey)) {
      return true;
    }
    if (workplace === "remote" && location.remote_countrywide) return true;
    return (workplace === "on_site" || workplace === "hybrid") && location.country_wide;
  });
  return { applicable: true, passed };
}

export function getStudentEvidence(
  job: Pick<RawJob, "employment_types" | "title" | "description">,
): StudentEvidenceSnapshot {
  const employmentTypes = Array.isArray(job.employment_types) ? [...job.employment_types] : [];
  const taggedWorkingStudent = employmentTypes.includes("working_student");
  const category: StudentEvidenceCategory = taggedWorkingStudent
    ? "tagged_working_student"
    : employmentTypes.length > 0
      ? "other_employment_type"
      : "missing_employment_types";
  const classification = classifyStoredEmploymentEvidence({
    title: job.title,
    description: job.description,
    employmentTypes,
  });
  return {
    employmentTypes,
    taggedWorkingStudent,
    category,
    provenance: "raw_jobs.employment_types",
    workingStudentEvidence: classification.evidence,
  };
}

function uniqueTerms(terms: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const term of terms) {
    const key = term.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(term);
    }
  }
  return result;
}

function makeGate(
  gate: MatchGateId,
  applicable: boolean,
  passed: boolean,
  matchedTerms: string[] = [],
): GateEvaluation {
  return { gate, applicable, passed, failed: !passed, matchedTerms };
}

interface GateMatchData {
  job: RawJob;
  settings: ResolvedSettings;
  requiredTerms: string[];
  combinedText: string;
  combinedLower: string;
  description: string;
  skillTerms: string[];
  quickRequiredTerms: string[];
  quickSkillTerms: string[];
  meaningfulRequiredTerms: string[];
  meaningfulSkillTerms: string[];
  excludedKeywords: string[];
  titleExclusionMatches: string[];
  blacklistedLocations: string[];
  globalConfigured: boolean;
}

function getGateMatchData(
  job: RawJob,
  settings: ResolvedSettings,
  requiredTerms: string[],
  skillTerms: string[],
): GateMatchData {
  const combinedText = normalizeText(`${job.title} ${job.description} ${job.location}`);
  const combinedLower = `${job.title} ${job.description} ${job.location}`.toLowerCase();
  const description = normalizeText(job.description);
  const hasRequired = requiredTerms.length > 0;
  const excludedKeywords = settings.excluded_keywords ?? [];
  const allowed = settings.global_mode_allowed_locations?.length ?? 0;
  const blocked = settings.global_mode_blocked_regions?.length ?? 0;

  return {
    job,
    settings,
    requiredTerms,
    combinedText,
    combinedLower,
    description,
    skillTerms,
    quickRequiredTerms: hasRequired ? getQuickCandidateMatches(combinedText, requiredTerms) : [],
    quickSkillTerms: getQuickCandidateMatches(description, skillTerms),
    meaningfulRequiredTerms: hasRequired
      ? getMeaningfulKeywordMatches(combinedLower, requiredTerms)
      : [],
    meaningfulSkillTerms: getMeaningfulKeywordMatches(job.description, skillTerms),
    excludedKeywords,
    titleExclusionMatches: getWholeWordMatches(job.title.toLowerCase(), excludedKeywords),
    blacklistedLocations: settings.blacklisted_locations ?? [],
    globalConfigured: allowed > 0 || blocked > 0,
  };
}

function evaluateGates(data: GateMatchData): Record<MatchGateId, GateEvaluation> {
  const { job, settings, requiredTerms } = data;
  const hasRequired = requiredTerms.length > 0;

  return {
    quick_required: makeGate(
      "quick_required",
      hasRequired,
      !hasRequired || data.quickRequiredTerms.length > 0,
      data.quickRequiredTerms,
    ),
    quick_skill: makeGate(
      "quick_skill",
      true,
      data.quickSkillTerms.length > 0,
      data.quickSkillTerms,
    ),
    exact_seniority: makeGate(
      "exact_seniority",
      true,
      passesSeniorityGate(job, settings),
      getMatchedLevels(job, settings),
    ),
    title_exclusions: makeGate(
      "title_exclusions",
      data.excludedKeywords.length > 0,
      passesExcludedKeywordsGate(job, settings),
      data.titleExclusionMatches,
    ),
    meaningful_required: makeGate(
      "meaningful_required",
      hasRequired,
      passesRequiredKeywordsGate(job, settings),
      data.meaningfulRequiredTerms,
    ),
    blacklist: makeGate(
      "blacklist",
      data.blacklistedLocations.length > 0,
      passesBlacklistedLocationsGate(job, settings),
    ),
    meaningful_skills: makeGate(
      "meaningful_skills",
      true,
      passesSkillMatchGate(job, settings),
      data.meaningfulSkillTerms,
    ),
    global_region: makeGate(
      "global_region",
      data.globalConfigured,
      passesGlobalModeGate(job, settings),
    ),
  };
}

function evaluateLocation(
  job: RawJob,
  settings: ResolvedSettings,
  options: AttributionOptions,
): LocationOutcome {
  const targetCountryCode = normalizeCountryCode(options.targetCountryCode ?? "DE");
  const countryCode = normalizeCountryCode(job.country_code);
  return {
    countryCode: job.country_code ?? null,
    effectiveCountryCode: countryCode,
    city: job.city ?? null,
    country: job.country,
    workplaceType: job.workplace_type ?? "unknown",
    isGermany: countryCode === "DE",
    isTargetCountry: countryCode !== null && countryCode === targetCountryCode,
    profileLocation: evaluateProfileLocationStage(job, settings.search_profile),
  };
}

function summarizeFailures(gates: Record<MatchGateId, GateEvaluation>) {
  const independentFailures = {} as Record<MatchGateId, boolean>;
  let independentFailureMask = 0;
  let firstFailure: MatchGateId | null = null;
  for (const gate of MATCH_GATE_ORDER) {
    const failed = gates[gate].failed;
    independentFailures[gate] = failed;
    if (failed) {
      independentFailureMask |= MATCH_GATE_BITS[gate];
      if (firstFailure === null) firstFailure = gate;
    }
  }
  return { independentFailures, independentFailureMask, firstFailure };
}

export function evaluateJobAttribution(
  job: RawJob,
  settings: ResolvedSettings,
  options: AttributionOptions = {},
): JobAttribution {
  const requiredTerms = getRequiredTerms(settings);
  const skillTerms = getSkillTerms(settings);
  const gates = evaluateGates(getGateMatchData(job, settings, requiredTerms, skillTerms));
  const { independentFailures, independentFailureMask, firstFailure } = summarizeFailures(gates);

  return {
    jobId: job.id,
    independentFailureMask,
    independentFailures,
    gates,
    firstFailure,
    passesPreGemini: firstFailure === null,
    matchedRequiredTerms: uniqueTerms([
      ...(gates.quick_required.passed ? gates.quick_required.matchedTerms : []),
      ...(gates.meaningful_required.passed ? gates.meaningful_required.matchedTerms : []),
    ]),
    matchedSkillTerms: uniqueTerms([
      ...(gates.quick_skill.passed ? gates.quick_skill.matchedTerms : []),
      ...(gates.meaningful_skills.passed ? gates.meaningful_skills.matchedTerms : []),
    ]),
    matchedSeniorityLevels: getMatchedLevels(job, settings),
    descriptionEmpty: job.description.trim().length === 0,
    location: evaluateLocation(job, settings, options),
    studentEvidence: getStudentEvidence(job),
  };
}
