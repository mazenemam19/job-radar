import type {
  EmploymentEvidenceMatch,
  EmploymentEvidenceSource,
  WorkingStudentEvidenceCategory,
} from "./employment-evidence";
import type { JobEmploymentType, SeniorityLevel } from "./types";

export type {
  EmploymentEvidenceMatch,
  EmploymentEvidenceSource,
  WorkingStudentEvidenceCategory,
} from "./employment-evidence";

export const MATCH_GATE_ORDER = [
  "quick_required",
  "quick_skill",
  "exact_seniority",
  "title_exclusions",
  "meaningful_required",
  "blacklist",
  "meaningful_skills",
  "global_region",
] as const;

export type MatchGateId = (typeof MATCH_GATE_ORDER)[number];
export type SequentialOutcome = MatchGateId | "passed";

export const MATCH_GATE_BITS: Record<MatchGateId, number> = {
  quick_required: 1 << 0,
  quick_skill: 1 << 1,
  exact_seniority: 1 << 2,
  title_exclusions: 1 << 3,
  meaningful_required: 1 << 4,
  blacklist: 1 << 5,
  meaningful_skills: 1 << 6,
  global_region: 1 << 7,
};

export interface GateEvaluation {
  gate: MatchGateId;
  applicable: boolean;
  passed: boolean;
  failed: boolean;
  matchedTerms: string[];
}

export interface ProfileLocationOutcome {
  applicable: boolean;
  passed: boolean;
}

export interface LocationOutcome {
  countryCode: string | null;
  effectiveCountryCode: string | null;
  city: string | null;
  country: string;
  workplaceType: string;
  isGermany: boolean;
  isTargetCountry: boolean;
  profileLocation: ProfileLocationOutcome;
}

export type StudentEvidenceCategory =
  | "tagged_working_student"
  | "other_employment_type"
  | "missing_employment_types";

export interface StudentWorkingStudentEvidence {
  category: WorkingStudentEvidenceCategory;
  confident: boolean;
  source: EmploymentEvidenceSource | null;
  storedTaggedWorkingStudent: boolean;
  matches: EmploymentEvidenceMatch[];
  bodyOnlyMatches: EmploymentEvidenceMatch[];
  assistantRoleMatches: EmploymentEvidenceMatch[];
  roleHeadings: string[];
}

export interface StudentEvidenceSnapshot {
  employmentTypes: JobEmploymentType[];
  taggedWorkingStudent: boolean;
  category: StudentEvidenceCategory;
  provenance: "raw_jobs.employment_types";
  workingStudentEvidence: StudentWorkingStudentEvidence;
}

export interface JobAttribution {
  jobId: string;
  independentFailureMask: number;
  independentFailures: Record<MatchGateId, boolean>;
  gates: Record<MatchGateId, GateEvaluation>;
  firstFailure: MatchGateId | null;
  passesPreGemini: boolean;
  matchedRequiredTerms: string[];
  matchedSkillTerms: string[];
  matchedSeniorityLevels: SeniorityLevel[];
  descriptionEmpty: boolean;
  location: LocationOutcome;
  studentEvidence: StudentEvidenceSnapshot;
}

export interface CohortAttributionSummary {
  total: number;
  independentFailureCounts: Record<MatchGateId, number>;
  independentApplicableCounts: Record<MatchGateId, number>;
  independentFailureTotal: number;
  sequentialFirstFailureCounts: Record<SequentialOutcome, number>;
  sequentialFailureTotal: number;
  sequentialReconcilesTotal: boolean;
}

export interface AttributionOptions {
  targetCountryCode?: string;
}
