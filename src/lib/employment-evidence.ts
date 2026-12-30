import {
  EMPLOYMENT_TYPE_ORDER,
  OTHER_EMPLOYMENT_RULES,
  UNCERTAIN_ASSISTANT_VOCABULARY,
  WORKING_STUDENT_VOCABULARY,
  extractRoleHeadings,
  stripExtractedRoleHeadings,
} from "./employment-vocabulary";
import type { VocabularyRule } from "./employment-vocabulary";
import type { JobEmploymentType } from "./types";

export { extractRoleHeadings } from "./employment-vocabulary";

export type EmploymentEvidenceSource = "provider_metadata" | "title_or_heading" | "body";

export type WorkingStudentEvidenceCategory =
  | "provider_metadata_confirmed"
  | "title_or_heading_confirmed"
  | "stored_tag_provider_presumed"
  | "body_only_uncertain"
  | "assistant_role_uncertain"
  | "none";

export const WORKING_STUDENT_EVIDENCE_CATEGORIES: readonly WorkingStudentEvidenceCategory[] = [
  "provider_metadata_confirmed",
  "title_or_heading_confirmed",
  "stored_tag_provider_presumed",
  "body_only_uncertain",
  "assistant_role_uncertain",
  "none",
];

export const STUDENT_CONFIDENCE_EVIDENCE =
  "employment-evidence.classifyStoredEmploymentEvidence" as const;

export interface EmploymentEvidenceMatch {
  term: string;
  matchedText: string;
  source: EmploymentEvidenceSource;
}

export interface WorkingStudentEvidence {
  category: WorkingStudentEvidenceCategory;
  confident: boolean;
  source: EmploymentEvidenceSource | null;
  matches: EmploymentEvidenceMatch[];
  bodyOnlyMatches: EmploymentEvidenceMatch[];
  assistantRoleMatches: EmploymentEvidenceMatch[];
  roleHeadings: string[];
}

export interface EmploymentEvidenceInput {
  providerMetadata?: string;
  title?: string;
  description?: string;
}

export interface EmploymentEvidenceClassification {
  employmentTypes: JobEmploymentType[];
  workingStudent: WorkingStudentEvidence;
}

export interface StoredEmploymentEvidenceInput {
  title?: string;
  description?: string;
  employmentTypes: readonly JobEmploymentType[];
}

export interface StoredEmploymentEvidenceResult {
  evidence: WorkingStudentEvidence & {
    storedTaggedWorkingStudent: boolean;
  };
  reconciliation: {
    currentEmploymentTypes: JobEmploymentType[];
    nextEmploymentTypes: JobEmploymentType[];
    changed: boolean;
    removedWorkingStudent: boolean;
    addedWorkingStudent: boolean;
  };
}

interface EvidenceSourceText {
  source: EmploymentEvidenceSource;
  text: string;
}

function collectMatches(
  rules: readonly VocabularyRule[],
  sources: readonly EvidenceSourceText[],
): EmploymentEvidenceMatch[] {
  const matches: EmploymentEvidenceMatch[] = [];
  for (const { source, text } of sources) {
    if (!text) continue;
    for (const rule of rules) {
      const match = text.match(rule.pattern);
      if (match?.[0]) {
        matches.push({ term: rule.term, matchedText: match[0], source });
      }
    }
  }
  return matches;
}

function sourcesFor(input: EmploymentEvidenceInput): {
  roleHeadings: string[];
  sources: EvidenceSourceText[];
} {
  const description = input.description ?? "";
  const roleHeadings = extractRoleHeadings(description);
  const titleText = [input.title ?? "", ...roleHeadings].filter(Boolean).join("\n");
  return {
    roleHeadings,
    sources: [
      { source: "provider_metadata", text: input.providerMetadata ?? "" },
      { source: "title_or_heading", text: titleText },
      { source: "body", text: stripExtractedRoleHeadings(description, roleHeadings) },
    ],
  };
}

function buildWorkingStudentEvidence(
  workingMatches: EmploymentEvidenceMatch[],
  assistantMatches: EmploymentEvidenceMatch[],
  roleHeadings: string[],
): WorkingStudentEvidence {
  const providerMatches = workingMatches.filter((match) => match.source === "provider_metadata");
  const titleMatches = workingMatches.filter((match) => match.source === "title_or_heading");
  const bodyMatches = workingMatches.filter((match) => match.source === "body");

  let category: WorkingStudentEvidenceCategory = "none";
  let source: EmploymentEvidenceSource | null = null;
  if (providerMatches.length > 0) {
    category = "provider_metadata_confirmed";
    source = "provider_metadata";
  } else if (titleMatches.length > 0) {
    category = "title_or_heading_confirmed";
    source = "title_or_heading";
  } else if (bodyMatches.length > 0) {
    category = "body_only_uncertain";
    source = "body";
  } else if (assistantMatches.length > 0) {
    category = "assistant_role_uncertain";
    source = assistantMatches[0].source;
  }

  return {
    category,
    confident:
      category === "provider_metadata_confirmed" || category === "title_or_heading_confirmed",
    source,
    matches: workingMatches,
    bodyOnlyMatches: bodyMatches,
    assistantRoleMatches: assistantMatches,
    roleHeadings,
  };
}

function collectEmploymentTypes(
  sources: readonly EvidenceSourceText[],
  workingStudent: WorkingStudentEvidence,
): JobEmploymentType[] {
  const matchedTypes = new Set<JobEmploymentType>();
  if (workingStudent.confident) matchedTypes.add("working_student");
  for (const rule of OTHER_EMPLOYMENT_RULES) {
    if (sources.some(({ text }) => text && rule.pattern.test(text))) {
      matchedTypes.add(rule.type);
    }
  }
  return EMPLOYMENT_TYPE_ORDER.filter((type) => matchedTypes.has(type));
}

export function classifyEmploymentEvidence(
  input: EmploymentEvidenceInput,
): EmploymentEvidenceClassification {
  const { roleHeadings, sources } = sourcesFor(input);
  const workingMatches = collectMatches(WORKING_STUDENT_VOCABULARY, sources);
  const assistantMatches = collectMatches(UNCERTAIN_ASSISTANT_VOCABULARY, sources);
  const workingStudent = buildWorkingStudentEvidence(
    workingMatches,
    assistantMatches,
    roleHeadings,
  );
  return {
    employmentTypes: collectEmploymentTypes(sources, workingStudent),
    workingStudent,
  };
}

function resolveStoredCategory(
  storedTaggedWorkingStudent: boolean,
  localEvidence: WorkingStudentEvidence,
): {
  category: WorkingStudentEvidenceCategory;
  source: EmploymentEvidenceSource | null;
} {
  if (localEvidence.category === "title_or_heading_confirmed") {
    return { category: "title_or_heading_confirmed", source: "title_or_heading" };
  }
  if (!storedTaggedWorkingStudent) {
    return { category: localEvidence.category, source: localEvidence.source };
  }
  if (localEvidence.category === "body_only_uncertain") {
    return { category: "body_only_uncertain", source: "body" };
  }
  if (localEvidence.category === "assistant_role_uncertain") {
    return { category: "assistant_role_uncertain", source: localEvidence.source };
  }
  return { category: "stored_tag_provider_presumed", source: null };
}

function reconcileWorkingStudentTag(
  currentEmploymentTypes: readonly JobEmploymentType[],
  storedTaggedWorkingStudent: boolean,
  shouldTag: boolean,
): {
  nextEmploymentTypes: JobEmploymentType[];
  changed: boolean;
  removedWorkingStudent: boolean;
  addedWorkingStudent: boolean;
} {
  const withoutWorkingStudent = currentEmploymentTypes.filter((type) => type !== "working_student");
  let nextEmploymentTypes: JobEmploymentType[];
  if (shouldTag && storedTaggedWorkingStudent) {
    nextEmploymentTypes = [...currentEmploymentTypes];
  } else if (shouldTag) {
    nextEmploymentTypes = ["working_student", ...withoutWorkingStudent];
  } else {
    nextEmploymentTypes = withoutWorkingStudent;
  }
  const removedWorkingStudent = storedTaggedWorkingStudent && !shouldTag;
  const addedWorkingStudent = !storedTaggedWorkingStudent && shouldTag;
  return {
    nextEmploymentTypes,
    changed: removedWorkingStudent || addedWorkingStudent,
    removedWorkingStudent,
    addedWorkingStudent,
  };
}

export function classifyStoredEmploymentEvidence(
  input: StoredEmploymentEvidenceInput,
): StoredEmploymentEvidenceResult {
  const local = classifyEmploymentEvidence({
    title: input.title,
    description: input.description,
  });
  const storedTaggedWorkingStudent = input.employmentTypes.includes("working_student");
  const { category, source } = resolveStoredCategory(
    storedTaggedWorkingStudent,
    local.workingStudent,
  );
  const confident =
    category === "provider_metadata_confirmed" ||
    category === "title_or_heading_confirmed" ||
    category === "stored_tag_provider_presumed";
  const reconciliation = reconcileWorkingStudentTag(
    input.employmentTypes,
    storedTaggedWorkingStudent,
    confident,
  );
  return {
    evidence: {
      category,
      confident,
      source,
      storedTaggedWorkingStudent,
      matches: local.workingStudent.matches,
      bodyOnlyMatches: local.workingStudent.bodyOnlyMatches,
      assistantRoleMatches: local.workingStudent.assistantRoleMatches,
      roleHeadings: local.workingStudent.roleHeadings,
    },
    reconciliation: {
      currentEmploymentTypes: [...input.employmentTypes],
      ...reconciliation,
    },
  };
}
