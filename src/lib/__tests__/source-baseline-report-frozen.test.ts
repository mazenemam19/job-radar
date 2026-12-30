import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSourceBaselineReport } from "../source-baseline-report";
import {
  attempt,
  fixtureCatalog,
  fixturePostings,
  posting,
  WINDOW_END,
  WINDOW_START,
} from "./source-baseline-fixtures-base";
import { fixtureAttempts } from "./source-baseline-fixtures-attempts";

function buildFixtureReport() {
  return buildSourceBaselineReport({
    windowStart: WINDOW_START,
    windowEnd: WINDOW_END,
    generatedAt: WINDOW_END,
    attempts: fixtureAttempts(),
    postings: fixturePostings(),
    catalog: fixtureCatalog(),
  });
}

describe("frozen source baseline window invariants", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is deterministic against later ingestion, input order and clock drift while retaining frozen queries", () => {
    const reportA = buildFixtureReport();
    const extraAttempt = attempt({
      runId: "r-later",
      companyId: "c1",
      selectedAt: "2026-12-20T00:00:00.000Z",
      mode: "local",
      requestAttempts: 10,
      initialRequestCount: 10,
      listRequestCount: 10,
      newCount: 10,
      persistedCount: 10,
      unchangedCount: 10,
      newJobIds: ["job-later"],
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2031-01-01T00:00:00.000Z"));
    const reportB = buildSourceBaselineReport({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      generatedAt: WINDOW_END,
      attempts: [...fixtureAttempts(), extraAttempt].reverse(),
      postings: [
        ...fixturePostings(),
        posting({
          jobId: "job-later",
          postedAt: "2026-12-19T00:00:00.000Z",
          firstSeenAt: "2026-12-19T01:00:00.000Z",
          countryCode: "DE",
        }),
      ].reverse(),
      catalog: [...fixtureCatalog()].reverse(),
    });

    expect(JSON.stringify(reportB)).toBe(JSON.stringify(reportA));
    expect(JSON.parse(JSON.stringify(reportA))).toEqual(reportA);
    expect(reportA.window.start).toBe(WINDOW_START);
    expect(reportA.window.end).toBe(WINDOW_END);
    expect(reportA.queries.queries.attempts.sql).toContain(
      `selected_at >= '${WINDOW_START}'::timestamptz`,
    );
  });

  it("records an input digest and documents mutable posting/catalog snapshot fields", () => {
    const baseline = buildFixtureReport();
    const mutatedPostings = fixturePostings().map((posting) =>
      posting.jobId === "job-de-student"
        ? { ...posting, title: "Mutated title", employmentTypes: [] }
        : posting,
    );
    const mutated = buildSourceBaselineReport({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      generatedAt: WINDOW_END,
      attempts: fixtureAttempts(),
      postings: mutatedPostings,
      catalog: fixtureCatalog(),
    });

    expect(baseline.snapshot.inputsDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(baseline.snapshot.mutableFields).toContain("raw_jobs.employment_types");
    expect(baseline.snapshot.reproducibilityNote).toContain("inputsDigest");
    expect(mutated.snapshot.inputsDigest).not.toBe(baseline.snapshot.inputsDigest);
    expect(mutated.snapshot.immutableFields).toEqual(baseline.snapshot.immutableFields);
  });

  it("uses inclusive UTC boundaries and reports unavailable rotation coverage without a catalog", () => {
    const report = buildSourceBaselineReport({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      attempts: [
        attempt({
          runId: "before",
          companyId: "a",
          selectedAt: "2026-11-30T23:59:59.999Z",
        }),
        attempt({ runId: "start", companyId: "a", selectedAt: WINDOW_START }),
        attempt({ runId: "end", companyId: "a", selectedAt: WINDOW_END }),
        attempt({
          runId: "after",
          companyId: "a",
          selectedAt: "2026-12-15T00:00:00.001Z",
        }),
      ],
    });

    expect(report.totals.attempts).toBe(2);
    expect(report.window.start).toBe(WINDOW_START);
    expect(report.window.end).toBe(WINDOW_END);
    expect(report.rotationCoverage.available).toBe(false);
    expect(report.rotationCoverage.reason).toContain("Catalog snapshot not provided");
    expect(report.evidenceGate.rotationsSatisfied).toBe(false);
    expect(report.evidenceGate.met).toBe(false);
    expect(report.newSourceCohort.available).toBe(false);
  });

  it("rejects invalid or inverted frozen windows", () => {
    expect(() =>
      buildSourceBaselineReport({
        windowStart: "not-a-date",
        windowEnd: WINDOW_END,
        attempts: [],
      }),
    ).toThrow("valid windowStart and windowEnd");
    expect(() =>
      buildSourceBaselineReport({
        windowStart: WINDOW_END,
        windowEnd: WINDOW_START,
        attempts: [],
      }),
    ).toThrow("windowStart before windowEnd");
    expect(() =>
      buildSourceBaselineReport({
        windowStart: "2026-12-01T00:00:00",
        windowEnd: WINDOW_END,
        attempts: [],
      }),
    ).toThrow("explicit UTC timestamps");
  });
});
