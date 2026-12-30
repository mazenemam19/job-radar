import {
  STUDENT_CONFIDENCE_EVIDENCE,
  WORKING_STUDENT_EVIDENCE_CATEGORIES,
} from "./employment-evidence";
import type { WorkingStudentEvidenceCategory } from "./employment-evidence";
import { mergeJobs, scoreJob } from "./scoring";
import { evaluateCohortAttribution } from "./student-attribution-cohort";
import {
  evaluateJobAttribution,
  evaluateProfileLocationStage,
  getStudentEvidence,
  normalizeCountryCode,
} from "./student-attribution";
import type { CohortAttributionSummary, StudentEvidenceCategory } from "./student-attribution";
import type { RawJob, ResolvedSettings, ScoredJob } from "./types";

export const REPORT_STAGE_ORDER = [
  "fetched",
  "effective_fresh",
  "resolved_de",
  "location_stage",
  "pre_gemini",
  "gemini",
  "scored_final",
] as const;

export type ReportStageKey = (typeof REPORT_STAGE_ORDER)[number];

export interface GeminiDecisionInput {
  pass: boolean;
  reviewed?: boolean;
  reason?: string | null;
  quotaExhausted?: boolean;
}

export interface GeminiReportInput {
  evaluated?: boolean;
  decisions?: Record<string, GeminiDecisionInput>;
}

export interface StudentAttributionReportInput {
  generatedAt: string;
  snapshotAt?: string;
  profileLabel: string;
  settings: ResolvedSettings;
  jobs: RawJob[];
  targetCountryCode?: string;
  gemini?: GeminiReportInput;
  query?: { jobLimit: number; truncated: boolean };
}

export interface StageBreakdowns {
  byAtsType: Record<string, number>;
  bySource: Record<string, number>;
  byCountry: Record<string, number>;
  byStudentEvidence: Record<StudentEvidenceCategory, number>;
  byWorkingStudentEvidence: Record<WorkingStudentEvidenceCategory, number>;
  byEmploymentTypes: Record<string, number>;
}

export interface ReportStage {
  key: ReportStageKey;
  count: number | null;
  deltaFromPrevious: number | null;
  breakdowns: StageBreakdowns | null;
  unknownReason: string | null;
}

export interface StudentAttributionReport {
  reportVersion: 1;
  generatedAt: string;
  snapshotAt: string;
  profile: {
    label: string;
    targetCountryCode: string;
  };
  stages: ReportStage[];
  attribution: {
    locationStageCohort: CohortAttributionSummary;
    workingStudentTaggedCohort: CohortAttributionSummary;
    workingStudentConfidentCohort: CohortAttributionSummary;
  };
  evidenceProvenance: {
    studentEmploymentEvidence: "raw_jobs.employment_types";
    studentConfidenceEvidence: typeof STUDENT_CONFIDENCE_EVIDENCE;
  };
  query?: { jobLimit: number; truncated: boolean };
}

function sortRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

function increment(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function getBreakdowns(jobs: RawJob[]): StageBreakdowns {
  const byAtsType: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  const byCountry: Record<string, number> = {};
  const byEmploymentTypes: Record<string, number> = {};
  const byStudentEvidence: Record<StudentEvidenceCategory, number> = {
    tagged_working_student: 0,
    other_employment_type: 0,
    missing_employment_types: 0,
  };
  const byWorkingStudentEvidence = Object.fromEntries(
    WORKING_STUDENT_EVIDENCE_CATEGORIES.map((category) => [category, 0]),
  ) as Record<WorkingStudentEvidenceCategory, number>;

  for (const job of jobs) {
    const atsType = job.ats_type?.trim() || "unknown";
    const source = job.source_name?.trim() || "unknown";
    const country = normalizeCountryCode(job.country_code) ?? (job.country?.trim() || "unknown");
    const studentEvidence = getStudentEvidence(job);
    const employmentKey = studentEvidence.employmentTypes.length
      ? [...studentEvidence.employmentTypes].sort().join("+")
      : "none";

    increment(byAtsType, atsType);
    increment(bySource, source);
    increment(byCountry, country);
    increment(byEmploymentTypes, employmentKey);
    byStudentEvidence[studentEvidence.category]++;
    byWorkingStudentEvidence[studentEvidence.workingStudentEvidence.category]++;
  }

  return {
    byAtsType: sortRecord(byAtsType),
    bySource: sortRecord(bySource),
    byCountry: sortRecord(byCountry),
    byStudentEvidence,
    byWorkingStudentEvidence: sortRecord(byWorkingStudentEvidence) as Record<
      WorkingStudentEvidenceCategory,
      number
    >,
    byEmploymentTypes: sortRecord(byEmploymentTypes),
  };
}

function makeStage(
  key: ReportStageKey,
  jobs: RawJob[] | null,
  previousCount: number | null,
  unknownReason: string | null = null,
): ReportStage {
  if (jobs === null) {
    return { key, count: null, deltaFromPrevious: null, breakdowns: null, unknownReason };
  }
  return {
    key,
    count: jobs.length,
    deltaFromPrevious: previousCount === null ? null : jobs.length - previousCount,
    breakdowns: getBreakdowns(jobs),
    unknownReason: null,
  };
}

export function getEffectiveTimestamp(
  job: Pick<RawJob, "posted_at" | "fetched_at" | "date_unknown">,
): string {
  if (job.date_unknown) return job.fetched_at;
  return job.posted_at === null || job.posted_at === undefined ? job.fetched_at : job.posted_at;
}

export function isEffectiveFresh(
  job: Pick<RawJob, "posted_at" | "fetched_at" | "date_unknown">,
  snapshotMs: number,
  jobAgeDays: number,
): boolean {
  const effectiveMs = Date.parse(getEffectiveTimestamp(job));
  if (Number.isNaN(effectiveMs)) return false;
  const cutoffMs = snapshotMs - Math.max(jobAgeDays, 0) * 86_400_000;
  return effectiveMs >= cutoffMs;
}

interface GeminiStageResult {
  passedJobs: RawJob[] | null;
  finalJobs: RawJob[] | null;
  unknownReason: string | null;
}

function unavailableGeminiStage(unknownReason: string): GeminiStageResult {
  return { passedJobs: null, finalJobs: null, unknownReason };
}

function scorePassedJobs(
  passedJobs: RawJob[],
  decisions: Record<string, GeminiDecisionInput>,
  settings: ResolvedSettings,
  snapshotMs: number,
): ScoredJob[] {
  const scoredJobs: ScoredJob[] = [];
  for (const job of passedJobs) {
    const decision = decisions[job.id];
    const scored = scoreJob(
      job,
      settings,
      true,
      decision.reason ?? null,
      decision.reviewed ?? true,
      decision.quotaExhausted ?? false,
      snapshotMs,
    );
    if (scored && scored.total_score > 0) scoredJobs.push(scored);
  }
  return scoredJobs;
}

function filterConfirmedJobs(scoredJobs: ScoredJob[], settings: ResolvedSettings): RawJob[] {
  const hasLocationToConfirm = (settings.search_profile?.locations.length ?? 0) > 0;
  return mergeJobs([], scoredJobs).filter((job) => !(hasLocationToConfirm && !job.country_code));
}

function evaluateGeminiAndScoring(
  preGeminiJobs: RawJob[],
  settings: ResolvedSettings,
  gemini: GeminiReportInput | undefined,
  snapshotMs: number,
): GeminiStageResult {
  if (!gemini || gemini.evaluated === false || !gemini.decisions) {
    return unavailableGeminiStage("gemini_not_evaluated_in_read_only_report");
  }

  const decisions = gemini.decisions;
  const missingCount = preGeminiJobs.filter((job) => !(job.id in decisions)).length;
  if (missingCount > 0) {
    return unavailableGeminiStage(`missing_gemini_decisions:${missingCount}`);
  }

  const passedJobs = preGeminiJobs.filter((job) => decisions[job.id]?.pass === true);
  const scoredJobs = scorePassedJobs(passedJobs, decisions, settings, snapshotMs);
  return {
    passedJobs,
    finalJobs: filterConfirmedJobs(scoredJobs, settings),
    unknownReason: null,
  };
}

export function buildStudentAttributionReport(
  input: StudentAttributionReportInput,
): StudentAttributionReport {
  const snapshotAt = input.snapshotAt ?? input.generatedAt;
  const snapshotMs = Date.parse(snapshotAt);
  if (Number.isNaN(snapshotMs)) {
    throw new Error("Student attribution report requires a valid snapshot timestamp");
  }
  const targetCountryCode = normalizeCountryCode(input.targetCountryCode ?? "DE") ?? "DE";
  const effectiveFreshJobs = input.jobs.filter((job) =>
    isEffectiveFresh(job, snapshotMs, input.settings.job_age_days),
  );
  const resolvedDeJobs = effectiveFreshJobs.filter(
    (job) => normalizeCountryCode(job.country_code) === targetCountryCode,
  );
  const locationStageJobs = resolvedDeJobs.filter(
    (job) => evaluateProfileLocationStage(job, input.settings.search_profile).passed,
  );
  const preGeminiJobs = locationStageJobs.filter(
    (job) => evaluateJobAttribution(job, input.settings, { targetCountryCode }).passesPreGemini,
  );
  const geminiResult = evaluateGeminiAndScoring(
    preGeminiJobs,
    input.settings,
    input.gemini,
    snapshotMs,
  );

  const stages: ReportStage[] = [];
  let previousCount: number | null = null;
  const pushStage = (
    key: ReportStageKey,
    jobs: RawJob[] | null,
    unknownReason: string | null = null,
  ) => {
    const stage = makeStage(key, jobs, previousCount, unknownReason);
    stages.push(stage);
    if (stage.count !== null) previousCount = stage.count;
  };

  pushStage("fetched", input.jobs);
  pushStage("effective_fresh", effectiveFreshJobs);
  pushStage("resolved_de", resolvedDeJobs);
  pushStage("location_stage", locationStageJobs);
  pushStage("pre_gemini", preGeminiJobs);
  pushStage("gemini", geminiResult.passedJobs, geminiResult.unknownReason);
  pushStage(
    "scored_final",
    geminiResult.finalJobs,
    geminiResult.passedJobs === null ? geminiResult.unknownReason : null,
  );

  const workingStudentJobs = effectiveFreshJobs.filter(
    (job) => getStudentEvidence(job).taggedWorkingStudent,
  );
  const workingStudentConfidentJobs = effectiveFreshJobs.filter((job) => {
    const evidence = getStudentEvidence(job);
    return evidence.taggedWorkingStudent && evidence.workingStudentEvidence.confident;
  });

  return {
    reportVersion: 1,
    generatedAt: input.generatedAt,
    snapshotAt,
    profile: {
      label: input.profileLabel,
      targetCountryCode,
    },
    stages,
    attribution: {
      locationStageCohort: evaluateCohortAttribution(locationStageJobs, input.settings, {
        targetCountryCode,
      }),
      workingStudentTaggedCohort: evaluateCohortAttribution(workingStudentJobs, input.settings, {
        targetCountryCode,
      }),
      workingStudentConfidentCohort: evaluateCohortAttribution(
        workingStudentConfidentJobs,
        input.settings,
        { targetCountryCode },
      ),
    },
    evidenceProvenance: {
      studentEmploymentEvidence: "raw_jobs.employment_types",
      studentConfidenceEvidence: STUDENT_CONFIDENCE_EVIDENCE,
    },
    ...(input.query ? { query: input.query } : {}),
  };
}
