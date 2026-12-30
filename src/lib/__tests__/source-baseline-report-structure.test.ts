import { describe, expect, it } from "vitest";
import { buildSourceBaselineReport } from "../source-baseline-report";
import {
  fixtureCatalog,
  fixturePostings,
  HOUR_MS,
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

describe("frozen source baseline source coverage and cohorts", () => {
  it("reports per-source last-attempt age, empty/error cohorts and streaks", () => {
    const report = buildFixtureReport();

    expect(report.sources.map((source) => source.key)).toEqual([
      "c1:local",
      "c2:global",
      "c3:global",
      "c4:global",
    ]);
    const c1 = report.sources[0];
    expect(c1.inCatalog).toBe(true);
    expect(c1.lastAttempt).toMatchObject({
      runId: "r7",
      state: "succeeded",
      ageMsFromWindowEnd: (7 * 24 + 14) * HOUR_MS,
      ageHoursFromWindowEnd: 182,
    });
    expect(c1.totals.attempts).toBe(3);
    expect(c1.totals.confirmedNewCount).toBe(1);
    expect(c1.totals.confirmedNewDeStudentCount).toBe(1);
    expect(c1.totals.legacyExcludedNewJobIdCount).toBe(1);
    expect(c1.totals.unresolvedNewJobIdCount).toBe(1);
    expect(c1.emptyStreak).toBe(0);
    expect(c1.errorStreak).toBe(0);

    const c2 = report.sources[1];
    expect(c2.lastAttempt).toMatchObject({ runId: "r4", state: "empty" });
    expect(c2.lastAttempt?.ageMsFromWindowEnd).toBe((10 * 24 + 14) * HOUR_MS);
    expect(c2.emptyStreak).toBe(1);

    const c3 = report.sources[2];
    expect(c3.lastAttempt).toMatchObject({
      runId: "r5",
      state: "persist-failed",
      errorClass: null,
    });
    expect(c3.errorStreak).toBe(1);
    expect(c3.totals.reconciliation.unpersistedJobIdCount).toBe(1);
    expect(c3.totals.partialPersistAttempts).toBe(1);

    const c4 = report.sources[3];
    expect(c4.lastAttempt).toMatchObject({ runId: "r8", state: "skipped" });
    expect(c4.lastAttempt?.ageMsFromWindowEnd).toBe((6 * 24 + 14) * HOUR_MS);
    expect(c4.totals.confirmedNewCount).toBe(3);
    expect(c4.totals.confirmedNewDeCount).toBe(3);

    expect(report.cohorts.byLastAttemptState).toEqual({
      none: 0,
      selected: 0,
      skipped: 1,
      succeeded: 1,
      empty: 1,
      failed: 0,
      "persist-failed": 1,
    });
    expect(report.cohorts.emptyLastAttemptKeys).toEqual(["c2:global"]);
    expect(report.cohorts.errorLastAttemptKeys).toEqual(["c3:global"]);
    expect(report.cohorts.skippedLastAttemptKeys).toEqual(["c4:global"]);
    expect(report.cohorts.trailingEmptySourceKeys).toEqual(["c2:global"]);
    expect(report.cohorts.trailingErrorSourceKeys).toEqual(["c3:global"]);
    expect(report.cohorts.emptyAttemptCount).toBe(2);
    expect(report.cohorts.failedAttemptCount).toBe(1);
    expect(report.cohorts.persistFailedAttemptCount).toBe(1);
    expect(report.cohorts.skippedAttemptCount).toBe(1);
  });

  it("reports new-source cohort, background-relevant discoveries and catalog insights", () => {
    const report = buildFixtureReport();

    expect(report.newSourceCohort.available).toBe(true);
    expect(report.newSourceCohort.catalogCreatedInWindowCount).toBe(1);
    expect(report.newSourceCohort.entries).toEqual([
      {
        companyId: "c4",
        companyName: "Company c4",
        atsType: "greenhouse",
        slug: "slug-c4",
        createdAt: "2026-12-05T00:00:00.000Z",
        modes: ["global"],
        attemptCount: 3,
        requestAttempts: 4,
        confirmedNewCount: 3,
        confirmedNewDeCount: 3,
        confirmedNewStudentCount: 0,
        confirmedNewDeStudentCount: 0,
      },
    ]);

    expect(report.backgroundRelevantDiscoveries).toMatchObject({
      confirmedNewCount: 5,
      deCount: 4,
      studentCount: 1,
      deStudentCount: 1,
      outsideDeStudentCount: 4,
      byMode: {
        local: { confirmedNewCount: 1, deCount: 1, studentCount: 1, deStudentCount: 1 },
        global: { confirmedNewCount: 4, deCount: 3, studentCount: 0, deStudentCount: 0 },
      },
    });
    expect(report.backgroundRelevantDiscoveries.bySource.map((row) => row.key)).toEqual([
      "c1:local",
      "c2:global",
      "c3:global",
      "c4:global",
    ]);
    expect(report.insights.join("\n")).toContain("External catalog changes: 1 catalog source");
    expect(report.insights.join("\n")).toContain("Catalog snapshot: 5 companies, 4 active pipeline tasks");
  });

  it("reconstructs per-source coverage over each full cursor rotation", () => {
    const coverage = buildFixtureReport().rotationCoverage;

    expect(coverage.available).toBe(true);
    expect(coverage.canonicalTaskCount).toBe(4);
    expect(coverage.rotationCount).toBe(3);
    expect(coverage.completeRotationCount).toBe(2);
    expect(coverage.orphanTaskKeys).toEqual([]);
    expect(coverage.rotations.map((rotation) => rotation.complete)).toEqual([true, true, false]);
    expect(coverage.rotations.map((rotation) => rotation.runIds)).toEqual([
      ["r1", "r2"],
      ["r3", "r4", "r5", "r6"],
      ["r7", "r8"],
    ]);
    expect(coverage.rotations[0].perSource.map((row) => row.key)).toEqual([
      "c1:local",
      "c2:global",
      "c3:global",
      "c4:global",
    ]);
    expect(coverage.rotations[0].perSource[2]).toMatchObject({
      key: "c3:global",
      selectedCount: 1,
      startedCount: 1,
      emptyCount: 1,
    });
    expect(coverage.rotations[1].perSource[2]).toMatchObject({
      key: "c3:global",
      startedCount: 1,
      persistFailedCount: 1,
    });
    expect(coverage.rotations[2].uncoveredStartedTaskKeys).toEqual([
      "c2:global",
      "c3:global",
      "c4:global",
    ]);
    expect(coverage.rotations[2].perSource[3]).toMatchObject({
      key: "c4:global",
      selectedCount: 1,
      startedCount: 0,
      skippedCount: 1,
    });
  });
});
