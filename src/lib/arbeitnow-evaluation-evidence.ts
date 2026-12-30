import {
  classifyEmploymentEvidence,
  WORKING_STUDENT_EVIDENCE_CATEGORIES,
} from "./employment-evidence";
import type { WorkingStudentEvidenceCategory } from "./employment-evidence";
import { getStudentEvidence } from "./student-attribution";
import { sortNumberRecord } from "./arbeitnow-evaluation-utils";
import {
  ARBEITNOW_EVIDENCE_SOURCES,
  type ArbeitnowEvidenceDistinctions,
  type ArbeitnowEvidenceSection,
  type ArbeitnowEvidenceSourceLabel,
  type ArbeitnowExclusiveEvidenceCategory,
  type ArbeitnowJobEvidence,
} from "./arbeitnow-evaluation-types";
import type { RawJob } from "./types";

function sourceLabelFor(category: WorkingStudentEvidenceCategory): ArbeitnowEvidenceSourceLabel {
  if (category === "title_or_heading_confirmed") return "title_or_heading";
  if (category === "provider_metadata_confirmed" || category === "stored_tag_provider_presumed") {
    return "provider_metadata";
  }
  if (category === "body_only_uncertain") return "body_uncertain";
  if (category === "assistant_role_uncertain") return "assistant_uncertain";
  return "none";
}

function exclusiveCategoryFor(
  category: WorkingStudentEvidenceCategory,
  broadInternshipOrPartTime: boolean,
): ArbeitnowExclusiveEvidenceCategory {
  if (category === "title_or_heading_confirmed") return "title_explicit_student";
  if (category === "provider_metadata_confirmed" || category === "stored_tag_provider_presumed") {
    return "provider_presumed_student";
  }
  if (category === "body_only_uncertain") return "uncertain_body_student";
  if (category === "assistant_role_uncertain") return "uncertain_assistant_student";
  return broadInternshipOrPartTime ? "broad_internship_part_time" : "non_student_other";
}

export function evaluateArbeitnowJobEvidence(
  job: Pick<RawJob, "title" | "description" | "employment_types">,
): ArbeitnowJobEvidence {
  const stored = getStudentEvidence(job).workingStudentEvidence;
  const local = classifyEmploymentEvidence({ title: job.title, description: job.description });
  const storedTypes = Array.isArray(job.employment_types) ? job.employment_types : [];
  const broadInternshipOrPartTime =
    [...storedTypes, ...local.employmentTypes].includes("internship") ||
    [...storedTypes, ...local.employmentTypes].includes("part_time");
  const category = stored.category;
  return {
    category,
    confidentStudent:
      category === "title_or_heading_confirmed" ||
      category === "provider_metadata_confirmed" ||
      category === "stored_tag_provider_presumed",
    sourceLabel: sourceLabelFor(category),
    exclusiveCategory: exclusiveCategoryFor(category, broadInternshipOrPartTime),
    storedTaggedWorkingStudent: stored.storedTaggedWorkingStudent,
    titleMatched: stored.matches.some((match) => match.source === "title_or_heading"),
    bodyOnlyMatched: stored.bodyOnlyMatches.length > 0,
    assistantMatched: stored.assistantRoleMatches.length > 0,
    broadInternshipOrPartTime,
  };
}

export function buildEvidenceMap(
  jobs: readonly Pick<RawJob, "id" | "title" | "description" | "employment_types">[],
): Map<string, ArbeitnowJobEvidence> {
  const map = new Map<string, ArbeitnowJobEvidence>();
  for (const job of jobs) map.set(job.id, evaluateArbeitnowJobEvidence(job));
  return map;
}

function emptyEvidenceCategoryRecord(): Record<WorkingStudentEvidenceCategory, number> {
  return Object.fromEntries(
    WORKING_STUDENT_EVIDENCE_CATEGORIES.map((category) => [category, 0]),
  ) as Record<WorkingStudentEvidenceCategory, number>;
}

function emptySourceRecord(): Record<ArbeitnowEvidenceSourceLabel, number> {
  return Object.fromEntries(ARBEITNOW_EVIDENCE_SOURCES.map((source) => [source, 0])) as Record<
    ArbeitnowEvidenceSourceLabel,
    number
  >;
}

function emptyDistinctions(): ArbeitnowEvidenceDistinctions {
  return {
    titleExplicitStudentRoles: 0,
    providerStoredTagPresumedStudentRoles: 0,
    uncertainBodyStudentLabels: 0,
    uncertainAssistantLabels: 0,
    broadInternshipsOrPartTimeWithoutConfidentStudentEvidence: 0,
    noStudentEvidence: 0,
    confidentStudentRoles: 0,
    broadInternshipsOrPartTimeAnyEvidence: 0,
  };
}

function addDistinction(
  distinctions: ArbeitnowEvidenceDistinctions,
  evidence: ArbeitnowJobEvidence,
): void {
  if (evidence.exclusiveCategory === "title_explicit_student") {
    distinctions.titleExplicitStudentRoles++;
  } else if (evidence.exclusiveCategory === "provider_presumed_student") {
    distinctions.providerStoredTagPresumedStudentRoles++;
  } else if (evidence.exclusiveCategory === "uncertain_body_student") {
    distinctions.uncertainBodyStudentLabels++;
  } else if (evidence.exclusiveCategory === "uncertain_assistant_student") {
    distinctions.uncertainAssistantLabels++;
  } else if (evidence.exclusiveCategory === "broad_internship_part_time") {
    distinctions.broadInternshipsOrPartTimeWithoutConfidentStudentEvidence++;
  } else {
    distinctions.noStudentEvidence++;
  }
  if (evidence.confidentStudent) distinctions.confidentStudentRoles++;
  if (evidence.broadInternshipOrPartTime) {
    distinctions.broadInternshipsOrPartTimeAnyEvidence++;
  }
}

export function buildEvidenceSection(
  jobs: readonly Pick<RawJob, "id" | "title" | "description" | "employment_types">[],
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
): ArbeitnowEvidenceSection {
  const byWorkingStudentEvidence = emptyEvidenceCategoryRecord();
  const byEvidenceSource = emptySourceRecord();
  const distinctions = emptyDistinctions();
  const signalCounts = {
    storedTaggedWorkingStudent: 0,
    titleMatched: 0,
    bodyOnlyMatched: 0,
    assistantMatched: 0,
  };

  for (const job of jobs) {
    const evidence = evidenceMap.get(job.id) ?? evaluateArbeitnowJobEvidence(job);
    byWorkingStudentEvidence[evidence.category]++;
    byEvidenceSource[evidence.sourceLabel]++;
    addDistinction(distinctions, evidence);
    if (evidence.storedTaggedWorkingStudent) signalCounts.storedTaggedWorkingStudent++;
    if (evidence.titleMatched) signalCounts.titleMatched++;
    if (evidence.bodyOnlyMatched) signalCounts.bodyOnlyMatched++;
    if (evidence.assistantMatched) signalCounts.assistantMatched++;
  }

  return {
    total: jobs.length,
    byWorkingStudentEvidence: sortNumberRecord(byWorkingStudentEvidence) as Record<
      WorkingStudentEvidenceCategory,
      number
    >,
    byEvidenceSource: sortNumberRecord(byEvidenceSource) as Record<
      ArbeitnowEvidenceSourceLabel,
      number
    >,
    signalCounts,
    distinctions,
    provenance: {
      employmentTypes: "raw_jobs.employment_types",
      classification: "employment-evidence.classifyStoredEmploymentEvidence",
    },
  };
}
