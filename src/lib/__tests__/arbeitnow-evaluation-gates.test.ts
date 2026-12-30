import { expect, it } from "vitest";
import {
  FIXTURE_GENERATED_AT,
  FIXTURE_WINDOW_END,
  FIXTURE_WINDOW_START,
  fixtureJobs,
  fixtureSettings,
  makeArbeitnowJob,
} from "./fixtures/arbeitnow-evaluation/fixture";
import { fixtureQueryMetadata } from "./fixtures/arbeitnow-evaluation/fixture-query";
import { buildArbeitnowEvaluationReport } from "../arbeitnow-evaluation-report";
import {
  passesEmploymentFilter,
  passesLocationFilter,
  passesSourceCountryFilter,
  passesWorkplaceFilter,
} from "../arbeitnow-evaluation-gates";
import type {
  ArbeitnowEvaluationReportInput,
  ArbeitnowStageKey,
} from "../arbeitnow-evaluation-types";
import type { ArbeitnowEvaluationReport } from "../arbeitnow-evaluation-report-types";
import type { GeminiReportInput } from "../student-attribution-report";
import type { ResolvedSettings } from "../types";

function buildReport(overrides: Partial<ArbeitnowEvaluationReportInput> = {}) {
  return buildArbeitnowEvaluationReport({
    generatedAt: FIXTURE_GENERATED_AT,
    windowStart: FIXTURE_WINDOW_START,
    windowEnd: FIXTURE_WINDOW_END,
    profiles: [{ label: "germany_pilot_defaults", settings: fixtureSettings }],
    jobs: fixtureJobs,
    comparisonJobs: [],
    query: fixtureQueryMetadata,
    ...overrides,
  });
}

function stageCount(report: ArbeitnowEvaluationReport, key: ArbeitnowStageKey): number | null {
  const stage = report.profiles[0].stages.find((item) => item.key === key);
  if (!stage) throw new Error(`Missing stage ${key}`);
  return stage.count;
}

it("applies DB filter semantics for unknown workplace, empty employment, source country, and unresolved country", () => {
  const profile = fixtureSettings.search_profile;
  expect(passesWorkplaceFilter({ workplace_type: "unknown" }, profile)).toBe(true);
  expect(passesWorkplaceFilter({ workplace_type: "on_site" }, profile)).toBe(true);
  expect(passesEmploymentFilter({ employment_types: [] }, profile)).toBe(true);
  expect(passesEmploymentFilter({ employment_types: ["full_time"] }, profile)).toBe(true);
  expect(
    passesEmploymentFilter(
      { employment_types: ["full_time"] },
      { ...profile!, workplace_types: [], employment_types: ["working_student"] },
    ),
  ).toBe(false);
  expect(passesSourceCountryFilter({ source_country_code: null }, profile)).toBe(true);
  expect(passesSourceCountryFilter({ source_country_code: "IL" }, profile)).toBe(false);
  expect(
    passesLocationFilter(
      { country_code: null, city: "Nürnberg", workplace_type: "remote" },
      profile,
    ),
  ).toBe(true);
  expect(
    passesLocationFilter({ country_code: "GB", city: "London", workplace_type: "remote" }, profile),
  ).toBe(false);
  expect(
    passesLocationFilter(
      { country_code: "DE", city: "Nuremberg", workplace_type: "hybrid" },
      profile,
    ),
  ).toBe(false);
  expect(
    passesLocationFilter(
      { country_code: "DE", city: "Nürnberg", workplace_type: "hybrid" },
      profile,
    ),
  ).toBe(true);
});

it("reports every stage from fetched_window through pre_gemini with drops", () => {
  const restrictedSettings: ResolvedSettings = {
    ...fixtureSettings,
    search_profile: {
      ...fixtureSettings.search_profile!,
      workplace_types: ["hybrid", "remote"],
      employment_types: ["working_student", "full_time"],
      source_country_exclusions: ["IL"],
    },
    excluded_keywords: ["backend"],
  };
  const base = fixtureJobs[0];
  const jobs = [
    ...fixtureJobs.slice(0, 3),
    makeArbeitnowJob({
      ...base,
      id: "gate-workplace",
      url: "https://www.arbeitnow.com/jobs/companies/gate/workplace",
      workplace_type: "on_site",
      employment_types: ["working_student"],
    }),
    makeArbeitnowJob({
      ...base,
      id: "gate-employment",
      url: "https://www.arbeitnow.com/jobs/companies/gate/employment",
      workplace_type: "remote",
      employment_types: ["internship"],
    }),
    makeArbeitnowJob({
      ...base,
      id: "gate-source-country",
      url: "https://www.arbeitnow.com/jobs/companies/gate/source-country",
      workplace_type: "remote",
      employment_types: ["working_student"],
      source_country_code: "IL",
    }),
    makeArbeitnowJob({
      ...base,
      id: "gate-location",
      url: "https://www.arbeitnow.com/jobs/companies/gate/location",
      workplace_type: "hybrid",
      employment_types: ["working_student"],
      country_code: "GB",
      city: "London",
      country: "UK",
    }),
    makeArbeitnowJob({
      ...base,
      id: "gate-quick",
      url: "https://www.arbeitnow.com/jobs/companies/gate/quick",
      workplace_type: "remote",
      employment_types: ["working_student"],
      description: "TypeScript role without the required text.",
    }),
    makeArbeitnowJob({
      ...base,
      id: "gate-settings",
      url: "https://www.arbeitnow.com/jobs/companies/gate/settings",
      workplace_type: "remote",
      employment_types: ["working_student"],
      title: "Senior Backend React Developer",
    }),
    makeArbeitnowJob({
      ...base,
      id: "gate-global",
      url: "https://www.arbeitnow.com/jobs/companies/gate/global",
      workplace_type: "remote",
      employment_types: ["working_student"],
      description: "React and TypeScript role. US only.",
    }),
  ];
  const report = buildReport({
    profiles: [{ label: "restricted", settings: restrictedSettings }],
    jobs,
    comparisonJobs: [],
  });
  const counts = Object.fromEntries(
    report.profiles[0].stages.map((stage) => [stage.key, stage.count]),
  );
  expect(counts).toEqual({
    fetched_window: 10,
    effective_fresh: 10,
    after_workplace_filter: 9,
    after_employment_filter: 8,
    after_source_country_filter: 7,
    after_location_filter: 6,
    quick_text: 5,
    after_settings_filter: 4,
    after_global_mode: 3,
    pre_gemini: 3,
    gemini_cached: null,
    scored: null,
    displayed: null,
  });
  expect(report.profiles[0].attribution.sequentialFirstFailureCounts).toMatchObject({
    quick_required: 1,
    exact_seniority: 1,
    global_region: 1,
    passed: 3,
  });
  expect(report.profiles[0].gemini).toMatchObject({
    evaluated: false,
    decisionSource: "cached_gemini_reviews_only",
    unknownReason: "cached_gemini_decisions_not_available",
  });
});

it("uses cached Gemini decisions only and leaves unknown when cached decisions are missing", () => {
  const preGeminiIds = [
    "j-date-unknown",
    "j-provider-de",
    "j-title-de",
    "j-title-de-dup-internal",
    "j-body-uncertain-de",
    "j-broad-intern-de",
    "j-nonstudent-de",
    "j-unresolved-country",
    "j-window-start",
    "j-window-end",
  ];
  const decisions: GeminiReportInput = {
    evaluated: true,
    decisions: Object.fromEntries(
      preGeminiIds.map((jobId) => [
        jobId,
        { pass: jobId !== "j-body-uncertain-de", reviewed: true, reason: `cached:${jobId}` },
      ]),
    ),
  };
  const report = buildReport({
    profiles: [{ label: "germany_pilot_defaults", settings: fixtureSettings, gemini: decisions }],
    comparisonJobs: [],
  });
  expect(stageCount(report, "pre_gemini")).toBe(10);
  expect(stageCount(report, "gemini_cached")).toBe(9);
  expect(stageCount(report, "scored")).toBe(9);
  expect(stageCount(report, "displayed")).toBe(8);
  expect(report.profiles[0].gemini).toEqual({
    evaluated: true,
    decisionSource: "cached_gemini_reviews_only",
    availableDecisionCount: 10,
    missingDecisionCount: 0,
    passedAvailableCount: 9,
    passedDecisionCount: 9,
    unknownReason: null,
  });
  const displayed = report.profiles[0].stages.find((stage) => stage.key === "displayed");
  expect(displayed?.unknownReason).toBeNull();
  expect(displayed?.deltaFromPrevious).toBe(-1);

  const partialDecisions = {
    evaluated: true,
    decisions: { "j-title-de": { pass: true, reviewed: true, reason: "cached" } },
  };
  const partial = buildReport({
    profiles: [
      { label: "germany_pilot_defaults", settings: fixtureSettings, gemini: partialDecisions },
    ],
    comparisonJobs: [],
  });
  expect(stageCount(partial, "gemini_cached")).toBeNull();
  expect(stageCount(partial, "scored")).toBeNull();
  expect(stageCount(partial, "displayed")).toBeNull();
  expect(partial.profiles[0].gemini).toMatchObject({
    evaluated: false,
    availableDecisionCount: 1,
    missingDecisionCount: 9,
    passedAvailableCount: 1,
    passedDecisionCount: null,
    unknownReason: "missing_cached_gemini_decisions:9",
  });
});

it("excludes non-positive scores and applies confirmed-location filtering on displayed results", () => {
  const settings: ResolvedSettings = {
    ...fixtureSettings,
    scoring_weights: { skill: 0, recency: 0, relocation: 0 },
  };
  const zeroScore = buildReport({
    profiles: [{ label: "zero", settings, gemini: undefined }],
    comparisonJobs: [],
  });
  expect(stageCount(zeroScore, "gemini_cached")).toBeNull();

  const onlyUnresolved = fixtureJobs.filter((job) => job.id === "j-unresolved-country");
  const cached: GeminiReportInput = {
    evaluated: true,
    decisions: { "j-unresolved-country": { pass: true, reviewed: true, reason: "cached" } },
  };
  const positiveSettings: ResolvedSettings = {
    ...fixtureSettings,
    scoring_weights: { skill: 1, recency: 0, relocation: 0 },
  };
  const unresolvedReport = buildReport({
    profiles: [{ label: "germany_pilot_defaults", settings: positiveSettings, gemini: cached }],
    jobs: onlyUnresolved,
    comparisonJobs: [],
  });
  expect(stageCount(unresolvedReport, "gemini_cached")).toBe(1);
  expect(stageCount(unresolvedReport, "scored")).toBe(1);
  expect(stageCount(unresolvedReport, "displayed")).toBe(0);

  const zeroSettings: ResolvedSettings = {
    ...fixtureSettings,
    scoring_weights: { skill: 0, recency: 0, relocation: 0 },
  };
  const zeroReport = buildReport({
    profiles: [{ label: "germany_pilot_defaults", settings: zeroSettings, gemini: cached }],
    jobs: onlyUnresolved,
    comparisonJobs: [],
  });
  expect(stageCount(zeroReport, "gemini_cached")).toBe(1);
  expect(stageCount(zeroReport, "scored")).toBe(0);
  expect(stageCount(zeroReport, "displayed")).toBe(0);
});
