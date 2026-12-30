import { describe, expect, it } from "vitest";
import cohort41Json from "./fixtures/student-attribution/cohort-41.json";
import profileFixture from "./fixtures/student-attribution/profile-settings.json";
import { MATCH_GATE_ORDER, evaluateJobAttribution } from "../student-attribution";
import { getWholeWordMatches } from "../scoring";
import type { RawJob, ResolvedSettings, SeniorityLevel } from "../types";

const settings = profileFixture.settings as unknown as ResolvedSettings;
const cohort41 = cohort41Json as unknown as RawJob[];

function makeJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    id: "seniority-edge-job",
    title: "Working Student Frontend",
    company: "Fixture Co",
    location: "Erlangen, Germany",
    country: "Germany",
    country_code: "DE",
    city: "Erlangen",
    country_flag: "DE",
    url: "https://fixtures.invalid/seniority-edge",
    description: "React working student role.",
    posted_at: "2026-12-28T12:00:00.000Z",
    fetched_at: "2026-12-28T12:00:00.000Z",
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "local",
    visa_sponsorship: false,
    source_name: "Fixture Source",
    ats_type: "greenhouse",
    created_at: "2026-12-28T12:00:00.000Z",
    workplace_type: "hybrid",
    employment_types: ["working_student"],
    ...overrides,
  };
}

type SeniorityKeywordField =
  | "junior_keywords"
  | "mid_keywords"
  | "senior_keywords"
  | "staff_keywords";

const SENIORITY_KEYWORD_FIELDS: Array<{
  level: SeniorityLevel;
  field: SeniorityKeywordField;
}> = [
  { level: "junior", field: "junior_keywords" },
  { level: "mid", field: "mid_keywords" },
  { level: "senior", field: "senior_keywords" },
  { level: "staff", field: "staff_keywords" },
];

function getFullBodySeniorityLevels(job: RawJob): SeniorityLevel[] {
  const text = `${job.title} ${job.description}`;
  return SENIORITY_KEYWORD_FIELDS.filter(
    ({ field }) => getWholeWordMatches(text, settings[field]).length > 0,
  ).map(({ level }) => level);
}

describe("title-level seniority attribution", () => {
  it("recreates the six student cohort patterns where only full-body seniority vetoed", () => {
    const baselineIds = [
      "fixture-job-1",
      "fixture-job-2",
      "fixture-job-12",
      "fixture-job-13",
      "fixture-job-14",
      "fixture-job-15",
    ];
    const baselineJobs = baselineIds.map((id) => {
      const job = cohort41.find((candidate) => candidate.id === id);
      if (!job) throw new Error(`Missing baseline job ${id}`);
      return job;
    });

    for (const job of baselineJobs) {
      const fullBodyLevels = getFullBodySeniorityLevels(job);
      expect(fullBodyLevels.length).toBeGreaterThan(0);
      expect(fullBodyLevels.every((level) => !settings.seniority_levels.includes(level))).toBe(
        true,
      );

      const attribution = evaluateJobAttribution(job, settings);
      expect(attribution.gates.exact_seniority).toMatchObject({
        applicable: true,
        passed: true,
        failed: false,
        matchedTerms: [],
      });
      expect(attribution.matchedSeniorityLevels).toEqual([]);
      expect(attribution.independentFailures.exact_seniority).toBe(false);
      expect(attribution.independentFailures.quick_required).toBe(true);
      expect(attribution.independentFailures.meaningful_required).toBe(true);
      expect(attribution.independentFailures.meaningful_skills).toBe(true);
      expect(attribution.independentFailures.blacklist).toBe(false);
      expect(attribution.independentFailures.global_region).toBe(false);
      expect(attribution.firstFailure).toBe("quick_required");

      const hasExcludedTitleKeyword = job.id === "fixture-job-1" || job.id === "fixture-job-2";
      expect(attribution.independentFailures.title_exclusions).toBe(hasExcludedTitleKeyword);
      expect(attribution.independentFailures.quick_skill).toBe(!hasExcludedTitleKeyword);
    }
  });

  it("reports title-level seniority evidence when headings and descriptions conflict", () => {
    const seniorHeadingWithStudentDescription = makeJob({
      id: "senior-heading",
      title: "Senior Frontend Engineer",
      description: "Working student React and TypeScript role reporting to a lead architect.",
    });
    const seniorHeadingResult = evaluateJobAttribution(
      seniorHeadingWithStudentDescription,
      settings,
    );
    expect(seniorHeadingResult.gates.exact_seniority).toMatchObject({
      passed: false,
      failed: true,
      matchedTerms: ["senior"],
    });
    expect(seniorHeadingResult.matchedSeniorityLevels).toEqual(["senior"]);
    expect(seniorHeadingResult.firstFailure).toBe("exact_seniority");

    const studentHeadingWithSeniorDescription = makeJob({
      id: "student-heading",
      title: "Working Student React Developer",
      description:
        "Senior-level React and TypeScript ownership with staff mentoring and lead architecture.",
    });
    const studentHeadingResult = evaluateJobAttribution(
      studentHeadingWithSeniorDescription,
      settings,
    );
    expect(studentHeadingResult.gates.exact_seniority).toMatchObject({
      passed: true,
      failed: false,
      matchedTerms: [],
    });
    expect(studentHeadingResult.matchedSeniorityLevels).toEqual([]);
    expect(studentHeadingResult.independentFailures).toMatchObject({
      exact_seniority: false,
      quick_required: false,
      quick_skill: false,
      meaningful_required: false,
      meaningful_skills: false,
    });
    expect(studentHeadingResult.passesPreGemini).toBe(true);
  });

  it("preserves the attribution gate order", () => {
    expect(MATCH_GATE_ORDER).toEqual([
      "quick_required",
      "quick_skill",
      "exact_seniority",
      "title_exclusions",
      "meaningful_required",
      "blacklist",
      "meaningful_skills",
      "global_region",
    ]);
  });
});
