import { describe, expect, it } from "vitest";
import goldenCasesJson from "./fixtures/employment-evidence/golden-cases.json";
import {
  WORKING_STUDENT_EVIDENCE_CATEGORIES,
  classifyEmploymentEvidence,
  classifyStoredEmploymentEvidence,
  extractRoleHeadings,
} from "../employment-evidence";
import type {
  EmploymentEvidenceSource,
  WorkingStudentEvidenceCategory,
} from "../employment-evidence";
import { getStudentEvidence } from "../student-attribution";
import type { JobEmploymentType, RawJob } from "../types";

interface GoldenCase {
  id: string;
  providerMetadata: string | null;
  title: string;
  description: string;
  expectedEmploymentTypes: JobEmploymentType[];
  expectedCategory: WorkingStudentEvidenceCategory;
  expectedConfident: boolean;
  expectedMatchedTerms: string[];
}

const goldenCases = goldenCasesJson as unknown as GoldenCase[];

function makeStoredJob(
  overrides: Partial<Pick<RawJob, "title" | "description" | "employment_types">> = {},
): Pick<RawJob, "title" | "description" | "employment_types"> {
  return {
    title: "Software Engineer",
    description: "Build React apps.",
    employment_types: [],
    ...overrides,
  };
}

describe("employment evidence golden cases", () => {
  it.each(goldenCases)("$id", (testCase) => {
    const result = classifyEmploymentEvidence({
      providerMetadata: testCase.providerMetadata ?? undefined,
      title: testCase.title,
      description: testCase.description,
    });

    expect(result.employmentTypes).toEqual(testCase.expectedEmploymentTypes);
    expect(result.workingStudent.category).toBe(testCase.expectedCategory);
    expect(result.workingStudent.confident).toBe(testCase.expectedConfident);
    const matchedTerms = result.workingStudent.matches.map((match) => match.term);
    for (const term of testCase.expectedMatchedTerms) {
      expect(matchedTerms).toContain(term);
    }
    if (!testCase.expectedConfident) {
      expect(result.employmentTypes).not.toContain("working_student");
    }
  });

  it("covers all working-student evidence categories across direct and stored classification", () => {
    const categories = new Set(goldenCases.map((testCase) => testCase.expectedCategory));
    const storedOnly = classifyStoredEmploymentEvidence({
      title: "React Trainee",
      description: "Office coordination.",
      employmentTypes: ["working_student"],
    });
    for (const category of WORKING_STUDENT_EVIDENCE_CATEGORIES) {
      if (category === "stored_tag_provider_presumed") {
        expect(storedOnly.evidence.category).toBe(category);
        continue;
      }
      expect(categories.has(category)).toBe(true);
    }
  });

  it("separates provider, title, and body evidence for the same working-student vocabulary", () => {
    const provider = classifyEmploymentEvidence({
      providerMetadata: "Working Student",
      title: "Software Engineer",
      description: "Build web apps.",
    });
    const title = classifyEmploymentEvidence({
      title: "Working Student Software Engineer",
      description: "Build web apps.",
    });
    const body = classifyEmploymentEvidence({
      title: "Software Engineer",
      description: "You will work with working students on the team.",
    });

    expect(provider.workingStudent).toMatchObject({
      category: "provider_metadata_confirmed",
      confident: true,
      source: "provider_metadata",
    });
    expect(title.workingStudent).toMatchObject({
      category: "title_or_heading_confirmed",
      confident: true,
      source: "title_or_heading",
    });
    expect(body.workingStudent).toMatchObject({
      category: "body_only_uncertain",
      confident: false,
      source: "body",
    });
    expect(provider.employmentTypes).toContain("working_student");
    expect(title.employmentTypes).toContain("working_student");
    expect(body.employmentTypes).not.toContain("working_student");
  });

  it("records evidence source and matched text audibly", () => {
    const result = classifyEmploymentEvidence({
      providerMetadata: "Werkstudent",
      title: "Working Student Frontend",
      description: "Als Werkstudent:in arbeitest du an React-Anwendungen.",
    });
    expect(result.workingStudent.matches).toEqual(
      expect.arrayContaining([
        {
          term: "werkstudent_forms",
          matchedText: "Werkstudent",
          source: "provider_metadata",
        },
        {
          term: "working_student_separated",
          matchedText: "Working Student",
          source: "title_or_heading",
        },
        {
          term: "werkstudent_forms",
          matchedText: "Werkstudent:in",
          source: "body",
        },
      ]),
    );
    const sources = new Set<EmploymentEvidenceSource>(
      result.workingStudent.matches.map((match) => match.source),
    );
    expect(sources).toEqual(
      new Set<EmploymentEvidenceSource>(["provider_metadata", "title_or_heading", "body"]),
    );
  });

  it("keeps multi-label alternatives as multiple canonical employment types", () => {
    const result = classifyEmploymentEvidence({
      title: "Werkstudent:in / Praktikant:in",
      description: "Alternative role labels for the same position.",
    });
    expect(result.employmentTypes).toEqual(["working_student", "internship"]);
    expect(result.workingStudent.confident).toBe(true);
  });

  it("extracts explicit role headings without treating body sentences as headings", () => {
    expect(extractRoleHeadings("## Werkstudent:in Frontend\nReact role")).toEqual([
      "Werkstudent:in Frontend",
    ]);
    expect(extractRoleHeadings("Position: Working Student Backend\nReact role")).toEqual([
      "Working Student Backend",
    ]);
    expect(
      extractRoleHeadings(
        "<h2>Werkstudent:in Data</h2><p>Body text mentions working students.</p>",
      ),
    ).toEqual(["Werkstudent:in Data"]);
    expect(extractRoleHeadings("We are looking for working students to join.")).toEqual([]);
  });
});

describe("stored employment evidence classification and reconciliation", () => {
  it("classifies persisted tags by title, provider-only, and body-only evidence", () => {
    const titleConfirmed = classifyStoredEmploymentEvidence({
      title: "Werkstudent:in Frontend",
      description: "React support.",
      employmentTypes: ["working_student"],
    });
    expect(titleConfirmed.evidence).toMatchObject({
      category: "title_or_heading_confirmed",
      confident: true,
      source: "title_or_heading",
      storedTaggedWorkingStudent: true,
    });
    expect(titleConfirmed.reconciliation.changed).toBe(false);

    const providerOnly = classifyStoredEmploymentEvidence({
      title: "React Trainee",
      description: "Office coordination and event planning.",
      employmentTypes: ["working_student"],
    });
    expect(providerOnly.evidence).toMatchObject({
      category: "stored_tag_provider_presumed",
      confident: true,
      source: null,
      storedTaggedWorkingStudent: true,
    });
    expect(providerOnly.reconciliation.changed).toBe(false);

    const bodyOnly = classifyStoredEmploymentEvidence({
      title: "Junior Frontend Developer",
      description: "You will work alongside working students on the team.",
      employmentTypes: ["working_student"],
    });
    expect(bodyOnly.evidence).toMatchObject({
      category: "body_only_uncertain",
      confident: false,
      source: "body",
      storedTaggedWorkingStudent: true,
    });
    expect(bodyOnly.reconciliation).toMatchObject({
      nextEmploymentTypes: [],
      changed: true,
      removedWorkingStudent: true,
      addedWorkingStudent: false,
    });
  });

  it("removes legacy body-only tags and adds confidently titled tags idempotently", () => {
    const legacy = classifyStoredEmploymentEvidence({
      title: "React Trainee",
      description: "We have working students on the team.",
      employmentTypes: ["working_student", "internship"],
    });
    expect(legacy.reconciliation.nextEmploymentTypes).toEqual(["internship"]);
    expect(legacy.reconciliation.removedWorkingStudent).toBe(true);

    const untaggedStrongTitle = classifyStoredEmploymentEvidence({
      title: "Werkstudentenstelle Data",
      description: "Support the data team.",
      employmentTypes: ["internship"],
    });
    expect(untaggedStrongTitle.reconciliation).toMatchObject({
      nextEmploymentTypes: ["working_student", "internship"],
      changed: true,
      addedWorkingStudent: true,
      removedWorkingStudent: false,
    });

    const secondPass = classifyStoredEmploymentEvidence({
      title: "Werkstudentenstelle Data",
      description: "Support the data team.",
      employmentTypes: untaggedStrongTitle.reconciliation.nextEmploymentTypes,
    });
    expect(secondPass.reconciliation.changed).toBe(false);
  });

  it("does not promote assistant roles to working-student tags", () => {
    const storedTaggedAssistant = classifyStoredEmploymentEvidence({
      title: "Studentische Hilfskraft",
      description: "Research support.",
      employmentTypes: ["working_student"],
    });
    expect(storedTaggedAssistant.evidence).toMatchObject({
      category: "assistant_role_uncertain",
      confident: false,
      storedTaggedWorkingStudent: true,
    });
    expect(storedTaggedAssistant.evidence.assistantRoleMatches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          term: "studentische_hilfskraft",
          source: "title_or_heading",
        }),
      ]),
    );
    expect(storedTaggedAssistant.reconciliation).toMatchObject({
      nextEmploymentTypes: [],
      removedWorkingStudent: true,
    });

    const untaggedAssistant = classifyStoredEmploymentEvidence({
      title: "Studentische Hilfskraft",
      description: "Research support.",
      employmentTypes: [],
    });
    expect(untaggedAssistant.evidence.category).toBe("assistant_role_uncertain");
    expect(untaggedAssistant.reconciliation.changed).toBe(false);
  });

  it("exposes the working-student evidence category in attribution snapshots", () => {
    expect(
      getStudentEvidence(
        makeStoredJob({
          title: "Werkstudent:in Backend",
          description: "Support the API team.",
          employment_types: ["working_student"],
        }),
      ),
    ).toMatchObject({
      taggedWorkingStudent: true,
      category: "tagged_working_student",
      workingStudentEvidence: {
        category: "title_or_heading_confirmed",
        confident: true,
        source: "title_or_heading",
      },
    });

    const bodyOnlySnapshot = getStudentEvidence(
      makeStoredJob({
        title: "Junior Backend Developer",
        description: "Work with working students on the team.",
        employment_types: ["working_student"],
      }),
    );
    expect(bodyOnlySnapshot.workingStudentEvidence).toMatchObject({
      category: "body_only_uncertain",
      confident: false,
      source: "body",
    });
    expect(bodyOnlySnapshot.workingStudentEvidence.bodyOnlyMatches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          term: "working_student_separated",
          source: "body",
        }),
      ]),
    );
  });
});
