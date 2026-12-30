import { afterEach, expect, it, vi } from "vitest";
import {
  FIXTURE_GENERATED_AT,
  FIXTURE_WINDOW_END,
  FIXTURE_WINDOW_START,
  fixtureComparisonJobs,
  fixtureJobs,
  fixtureSettings,
  makeArbeitnowJob,
} from "./fixtures/arbeitnow-evaluation/fixture";
import { fixtureQueryMetadata } from "./fixtures/arbeitnow-evaluation/fixture-query";
import { buildFixtureReport } from "./fixtures/arbeitnow-evaluation/build-report";
import { serializeArbeitnowEvaluationReport } from "../arbeitnow-evaluation-report";

it("freezes UTC window, source metadata, query shape, and read-only assertions", () => {
  const report = buildFixtureReport({ windowStart: "2026-12-01T02:00:00+02:00" });
  expect(report.frozenWindow).toEqual({
    windowStart: FIXTURE_WINDOW_START,
    windowEnd: FIXTURE_WINDOW_END,
    timezone: "UTC",
    boundary: "inclusive",
    membershipField: "fetched_at",
    effectiveFreshAsOf: FIXTURE_WINDOW_END,
  });
  expect(report.generatedAt).toBe(FIXTURE_GENERATED_AT);
  expect(report.snapshotAt).toBe(FIXTURE_WINDOW_END);
  expect(report.source).toEqual({
    name: "Arbeitnow",
    atsType: "arbeitnow",
    officialApiReference: "https://www.arbeitnow.com/blog/job-board-api",
    termsReference: "https://www.arbeitnow.com/terms",
    connectorModified: false,
    paginationModified: false,
    commercialTermsModified: false,
    notificationBehaviorModified: false,
  });
  expect(report.readOnly).toEqual({
    readOnly: true,
    databaseWrites: 0,
    connectorFetches: 0,
    liveGeminiCalls: 0,
  });
  expect(report.query).toEqual(fixtureQueryMetadata);
  expect(report.assumptions.length).toBeGreaterThanOrEqual(8);
});

it("includes window boundaries and excludes rows outside the frozen window", () => {
  const beforeStart = makeArbeitnowJob({
    id: "j-before-window",
    url: "https://www.arbeitnow.com/jobs/companies/before/j-before-0001",
    fetched_at: "2026-11-30T23:59:59.999Z",
  });
  const afterEnd = makeArbeitnowJob({
    id: "j-after-window",
    url: "https://www.arbeitnow.com/jobs/companies/after/j-after-0002",
    fetched_at: "2026-12-29T00:00:00.001Z",
  });
  const report = buildFixtureReport({ jobs: [beforeStart, afterEnd, ...fixtureJobs] });
  expect(report.slugs.fetchedRows).toBe(11);
  expect(report.slugs.uniqueCanonicalIds).toBe(11);
  const stage = report.profiles[0].stages.find((item) => item.key === "fetched_window");
  expect(stage?.count).toBe(11);
});

it("preserves posted_at fallback provenance and applies enabled pipeline modes", () => {
  const missingPostedAt = {
    ...makeArbeitnowJob({
      id: "j-missing-posted",
      url: "https://www.arbeitnow.com/jobs/companies/missing/j-missing-posted",
      fetched_at: FIXTURE_WINDOW_END,
      date_unknown: false,
    }),
    posted_at_missing: true,
  };
  const freshReport = buildFixtureReport({ jobs: [missingPostedAt] });
  expect(freshReport.effectiveFresh.byDateBasis).toEqual({
    date_unknown: 0,
    posted_at: 0,
    fetched_at_fallback: 1,
  });
  expect(freshReport.duplicates.internalDuplicateGroups).toEqual([]);

  const disabled = buildFixtureReport({
    jobs: fixtureJobs,
    profiles: [
      {
        label: "germany_pilot_defaults",
        settings: { ...fixtureSettings, pipeline_local: false, pipeline_global: false },
      },
    ],
  });
  expect(disabled.query.filters.modes).toEqual([]);
  expect(disabled.profiles[0].stages.find((stage) => stage.key === "effective_fresh")?.count).toBe(
    0,
  );
  expect(disabled.profiles[0].stages.find((stage) => stage.key === "pre_gemini")?.count).toBe(0);
});

it("produces identical serialization on repeated builds and ignores later ingestion", () => {
  const first = buildFixtureReport();
  const saved = serializeArbeitnowEvaluationReport(first);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
  const repeated = buildFixtureReport({ jobs: [...fixtureJobs] });
  expect(serializeArbeitnowEvaluationReport(repeated)).toBe(saved);
  const laterJob = makeArbeitnowJob({
    id: "j-later",
    url: "https://www.arbeitnow.com/jobs/companies/later/later-9999",
    fetched_at: "2026-12-30T00:00:00.000Z",
  });
  const laterComparison = {
    ...fixtureComparisonJobs[0],
    id: "cmp-later",
    fetchedAt: "2026-12-30T00:00:00.000Z",
  };
  const withLaterIngestion = buildFixtureReport({
    jobs: [...fixtureJobs, laterJob],
    comparisonJobs: [...fixtureComparisonJobs, laterComparison],
  });
  expect(serializeArbeitnowEvaluationReport(withLaterIngestion)).toBe(saved);
  expect(JSON.stringify(first)).not.toContain("j-later");
  vi.useRealTimers();
});

it("redacts private settings, prompts, and user identifiers", () => {
  const serialized = serializeArbeitnowEvaluationReport(buildFixtureReport());
  expect(serialized).not.toContain("Anonymized Arbeitnow fixture prompt");
  expect(serialized).not.toContain("expert_skills");
  expect(serialized).not.toContain("required_keywords");
  expect(serialized).not.toContain("password");
  expect(serialized).not.toContain("user_id");
  expect(serialized).not.toContain("admin-id");
});

it("validates window ordering and required profiles", () => {
  expect(() =>
    buildFixtureReport({ windowStart: FIXTURE_WINDOW_END, windowEnd: FIXTURE_WINDOW_START }),
  ).toThrow("windowStart <= windowEnd");
  expect(() => buildFixtureReport({ profiles: [] })).toThrow("at least one profile");
  expect(() => buildFixtureReport({ windowStart: "not-a-date" })).toThrow("valid windowStart");
});

it("summarizes fetched slugs, effective freshness, oldest age, and enumeration gaps", () => {
  const report = buildFixtureReport();
  expect(report.slugs).toEqual({
    fetchedRows: 11,
    fetchedSlugRows: 11,
    uniqueSlugs: 11,
    duplicateSlugRows: 0,
    duplicateSlugGroups: 0,
    missingSlugRows: 0,
    uniqueCanonicalIds: 11,
    slugSource: "url_path_last_segment",
  });
  expect(report.effectiveFresh).toEqual({
    settingsJobAgeDays: 7,
    count: 10,
    byDateBasis: { date_unknown: 1, posted_at: 9, fetched_at_fallback: 0 },
  });
  expect(report.enumeration.observationBatches).toEqual([
    { fetchedAt: "2026-12-01T00:00:00.000Z", rowCount: 1 },
    { fetchedAt: "2026-12-28T00:00:00.000Z", rowCount: 1 },
    { fetchedAt: "2026-12-28T06:00:00.000Z", rowCount: 2 },
    { fetchedAt: "2026-12-28T12:00:00.000Z", rowCount: 2 },
    { fetchedAt: "2026-12-28T18:00:00.000Z", rowCount: 3 },
    { fetchedAt: "2026-12-28T20:00:00.000Z", rowCount: 1 },
    { fetchedAt: "2026-12-29T00:00:00.000Z", rowCount: 1 },
  ]);
  expect(report.enumeration.enumerationGaps.map((gap) => gap.gapHours)).toEqual([
    648, 6, 6, 6, 2, 4,
  ]);
  expect(report.enumeration.maxGapHours).toBe(648);
  expect(report.enumeration.oldestEnumeratedEffectiveAt).toBe("2026-12-21T23:59:59.000Z");
  expect(report.enumeration.newestEnumeratedEffectiveAt).toBe("2026-12-28T18:00:00.000Z");
  expect(report.enumeration.oldestEnumeratedAgeDays).toBeCloseTo(
    (Date.parse(FIXTURE_WINDOW_END) - Date.parse("2026-12-21T23:59:59.000Z")) / 86_400_000,
    5,
  );
});

afterEach(() => {
  vi.useRealTimers();
});
