import { describe, expect, it, vi } from "vitest";
import cohort41Json from "./fixtures/student-attribution/cohort-41.json";
import cohort485Json from "./fixtures/student-attribution/cohort-485.json";
import profileFixture from "./fixtures/student-attribution/profile-settings.json";
import { evaluateCohortAttribution } from "../student-attribution-cohort";
import { MATCH_GATE_BITS, MATCH_GATE_ORDER, evaluateJobAttribution } from "../student-attribution";
import { selectPreGeminiCandidates } from "../dashboard-route";
import {
  getQuickCandidateMatches,
  normalizeText,
  passesQuickTextCandidate,
} from "../quick-text-match";
import { hasMeaningfulKeywordMatch, passesSkillMatchGate } from "../scoring";
import type { RawJob, ResolvedSettings } from "../types";

const settings = profileFixture.settings as unknown as ResolvedSettings;
const cohort41 = cohort41Json as unknown as RawJob[];
const cohort485 = cohort485Json as unknown as RawJob[];
const FROZEN_TIMESTAMP = profileFixture.frozen_snapshot;

function makeJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    id: "edge-job",
    title: "Working Student Frontend",
    company: "Fixture Co",
    location: "Erlangen, Germany",
    country: "Germany",
    country_code: "DE",
    city: "Erlangen",
    country_flag: "DE",
    url: "https://fixtures.invalid/edge",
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

describe("student attribution API", () => {
  it("evaluates independent failure bits and the first sequential failure separately", () => {
    const result = evaluateJobAttribution(cohort41[0], settings, { targetCountryCode: "DE" });

    expect(result.firstFailure).toBe("quick_required");
    expect(result.passesPreGemini).toBe(false);
    expect(result.independentFailures).toEqual({
      quick_required: true,
      quick_skill: false,
      exact_seniority: false,
      title_exclusions: true,
      meaningful_required: true,
      blacklist: false,
      meaningful_skills: true,
      global_region: false,
    });
    const expectedMask =
      MATCH_GATE_BITS.quick_required |
      MATCH_GATE_BITS.title_exclusions |
      MATCH_GATE_BITS.meaningful_required |
      MATCH_GATE_BITS.meaningful_skills;
    expect(result.independentFailureMask).toBe(expectedMask);
    expect(result.matchedSkillTerms).toEqual(expect.arrayContaining(["Vite", "Vitest"]));
    expect(result.matchedRequiredTerms).toEqual([]);
    expect(result.matchedSeniorityLevels).toEqual([]);
    expect(result.gates.exact_seniority).toMatchObject({
      applicable: true,
      passed: true,
      failed: false,
      matchedTerms: [],
    });
    expect(result.descriptionEmpty).toBe(false);
    expect(result.location).toMatchObject({
      countryCode: "DE",
      effectiveCountryCode: "DE",
      city: "Nürnberg",
      isGermany: true,
      profileLocation: { applicable: true, passed: true },
    });
    expect(result.studentEvidence).toEqual({
      employmentTypes: ["working_student"],
      taggedWorkingStudent: true,
      category: "tagged_working_student",
      provenance: "raw_jobs.employment_types",
      workingStudentEvidence: {
        category: "title_or_heading_confirmed",
        confident: true,
        source: "title_or_heading",
        storedTaggedWorkingStudent: true,
        matches: [
          {
            term: "working_student_separated",
            matchedText: "Working Student",
            source: "title_or_heading",
          },
        ],
        bodyOnlyMatches: [],
        assistantRoleMatches: [],
        roleHeadings: [],
      },
    });
  });

  it("reports empty-description and unknown-location states explicitly", () => {
    const result = evaluateJobAttribution(
      makeJob({
        description: "",
        country_code: null,
        country: "Unknown",
        city: null,
        employment_types: [],
      }),
      settings,
    );

    expect(result.descriptionEmpty).toBe(true);
    expect(result.location).toMatchObject({
      countryCode: null,
      effectiveCountryCode: null,
      isGermany: false,
      profileLocation: { applicable: true, passed: true },
    });
    expect(result.studentEvidence.category).toBe("missing_employment_types");
    expect(result.independentFailures.quick_skill).toBe(true);
    expect(result.independentFailures.meaningful_skills).toBe(true);
  });

  it("places global-region rejection after all earlier gates", () => {
    const blocked = makeJob({
      title: "Working Student React Developer",
      description: "React and TypeScript role. PST timezone.",
      employment_types: ["working_student"],
    });
    const result = evaluateJobAttribution(blocked, settings);

    expect(result.gates.meaningful_skills.passed).toBe(true);
    expect(result.independentFailures.global_region).toBe(true);
    expect(result.firstFailure).toBe("global_region");
  });

  it("keeps the existing selector results unchanged against attribution", () => {
    const selected41 = selectPreGeminiCandidates(cohort41, settings).map((job) => job.id);
    expect(selected41).toEqual([]);

    const expectedPassedIds = [
      ...Array.from({ length: 20 }, (_, index) => `fixture-job-${1456 + index}`),
      ...Array.from({ length: 7 }, (_, index) => `fixture-job-${1479 + index}`),
    ];
    const selected485 = selectPreGeminiCandidates(cohort485, settings).map((job) => job.id);
    expect(selected485).toEqual(expectedPassedIds);

    const attributed485 = cohort485
      .filter((job) => evaluateJobAttribution(job, settings).passesPreGemini)
      .map((job) => job.id);
    expect(selected485).toEqual(attributed485);
  });
});

describe("frozen 41-row working-student cohort", () => {
  it("reproduces independent overlapping failures without conflating them with sequential outcomes", () => {
    const summary = evaluateCohortAttribution(cohort41, settings);

    expect(summary.total).toBe(41);
    expect(summary.independentFailureCounts).toEqual({
      quick_required: 41,
      quick_skill: 39,
      exact_seniority: 0,
      title_exclusions: 11,
      meaningful_required: 41,
      blacklist: 0,
      meaningful_skills: 41,
      global_region: 0,
    });
    expect(summary.independentApplicableCounts).toEqual({
      quick_required: 41,
      quick_skill: 41,
      exact_seniority: 41,
      title_exclusions: 41,
      meaningful_required: 41,
      blacklist: 41,
      meaningful_skills: 41,
      global_region: 41,
    });
    expect(summary.independentFailureTotal).toBe(173);
    expect(summary.independentFailureTotal).toBeGreaterThan(summary.total);
    expect(summary.sequentialFirstFailureCounts.quick_required).toBe(41);
    expect(summary.sequentialFirstFailureCounts.passed).toBe(0);
    expect(summary.sequentialFailureTotal).toBe(41);
    expect(summary.sequentialReconcilesTotal).toBe(true);
    expect(summary.independentFailureTotal).not.toBe(summary.sequentialFailureTotal);

    const first = evaluateJobAttribution(cohort41[0], settings);
    expect(first.firstFailure).toBe("quick_required");
    expect(Object.values(first.independentFailures).filter(Boolean).length).toBeGreaterThan(1);
    expect(
      cohort41.every(
        (job) => evaluateJobAttribution(job, settings).firstFailure === "quick_required",
      ),
    ).toBe(true);
  });
});

describe("frozen 485-row location cohort", () => {
  it("reconciles sequential first-failure counts to the cohort total", () => {
    const summary = evaluateCohortAttribution(cohort485, settings);

    expect(summary.total).toBe(485);
    expect(summary.sequentialFirstFailureCounts).toEqual({
      quick_required: 451,
      quick_skill: 4,
      exact_seniority: 0,
      title_exclusions: 0,
      meaningful_required: 3,
      blacklist: 0,
      meaningful_skills: 0,
      global_region: 0,
      passed: 27,
    });
    const sequentialValues = Object.values(summary.sequentialFirstFailureCounts);
    expect(sequentialValues.reduce((sum, value) => sum + value, 0)).toBe(485);
    expect(summary.sequentialFailureTotal).toBe(458);
    expect(summary.sequentialReconcilesTotal).toBe(true);

    const expectedPassedIds = [
      ...Array.from({ length: 20 }, (_, index) => `fixture-job-${1456 + index}`),
      ...Array.from({ length: 7 }, (_, index) => `fixture-job-${1479 + index}`),
    ];
    const passedJobs = cohort485.filter(
      (job) => evaluateJobAttribution(job, settings).passesPreGemini,
    );
    expect(passedJobs.map((job) => job.id)).toEqual(expectedPassedIds);
    expect(summary.independentFailureTotal).toBeGreaterThan(summary.sequentialFailureTotal);
  });
});

describe("whole-word exact gate versus broad quick matching", () => {
  it("admits Vite/Vitest substrings quickly while exact whole-word matching rejects Vitestro and Viterbo", () => {
    const description = "Our tooling uses Vitestro and Viterbo for builds.";
    const normalized = normalizeText(description);
    expect(getQuickCandidateMatches(normalized, ["Vite", "Vitest"])).toEqual(["Vite", "Vitest"]);
    expect(hasMeaningfulKeywordMatch(description, ["Vite", "Vitest"])).toBe(false);
    expect(hasMeaningfulKeywordMatch("We use Vite daily", ["Vite"])).toBe(true);

    const job = makeJob({
      title: "React Working Student",
      description,
    });
    expect(passesQuickTextCandidate(job, ["react"], ["Vite", "Vitest"])).toBe(true);
    expect(passesSkillMatchGate(job, settings)).toBe(false);

    const attribution = evaluateJobAttribution(job, settings);
    expect(attribution.gates.quick_skill.passed).toBe(true);
    expect(attribution.gates.meaningful_required.passed).toBe(true);
    expect(attribution.gates.meaningful_skills.passed).toBe(false);
    expect(attribution.firstFailure).toBe("meaningful_skills");
    expect(attribution.matchedSkillTerms).toEqual(["Vite", "Vitest"]);
  });

  it("does not call the network while evaluating attribution", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
    expect(() => evaluateCohortAttribution(cohort41, settings)).not.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("keeps frozen fixture metadata stable", () => {
    expect(FROZEN_TIMESTAMP).toBe("2026-12-29T23:35:14.726Z");
    expect(MATCH_GATE_ORDER).toHaveLength(8);
  });
});
