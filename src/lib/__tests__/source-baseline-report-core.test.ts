import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSourceBaselineReport } from "../source-baseline-report";
import { SOURCE_BASELINE_HISTORICAL_SNAPSHOT_CONTEXT } from "../source-baseline-report-types";
import {
  DAY_MS,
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

describe("frozen source baseline report core", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("freezes window, definitions and read-only query metadata", () => {
    const report = buildFixtureReport();

    expect(report.reportVersion).toBe(1);
    expect(report.outputVersion).toBe("source-baseline-report-v1");
    expect(report.readOnly).toBe(true);
    expect(report.generatedAt).toBe(WINDOW_END);
    expect(report.window).toEqual({
      start: WINDOW_START,
      end: WINDOW_END,
      durationMs: 14 * DAY_MS,
      durationDays: 14,
      utcNormalized: true,
    });
    expect(report.definitions.legacyExclusion).toContain("first_seen_basis = 'observed'");
    expect(report.definitions.legacyExclusion).toContain("legacy_baseline");
    expect(report.definitions.historicalSnapshotContext).toBe(
      SOURCE_BASELINE_HISTORICAL_SNAPSHOT_CONTEXT,
    );
    expect(report.definitions.historicalSnapshotContext).toContain("47,375");
    expect(report.definitions.historicalSnapshotContext).toContain("repeated response stock");
    expect(report.definitions.historicalSnapshotContext).toContain("never a causal baseline");

    expect(report.queries.windowStart).toBe(WINDOW_START);
    expect(report.queries.windowEnd).toBe(WINDOW_END);
    expect(report.queries.queries.attempts.operation).toBe("select");
    expect(report.queries.queries.attempts.readOnly).toBe(true);
    expect(report.queries.queries.attempts.sql).toContain(
      `selected_at >= '${WINDOW_START}'::timestamptz`,
    );
    expect(report.queries.queries.attempts.sql).toContain(
      `selected_at <= '${WINDOW_END}'::timestamptz`,
    );
    for (const query of Object.values(report.queries.queries)) {
      expect(query.operation).toBe("select");
      expect(query.readOnly).toBe(true);
      expect(query.sql).not.toMatch(
        /\b(insert\s+into|update\s+public|delete\s+from|alter\s+table|drop\s+table|truncate)\b/i,
      );
    }
  });

  it("summarizes requests, persistence reconciliation and legacy-safe new facets", () => {
    const report = buildFixtureReport();

    expect(report.totals.attempts).toBe(10);
    expect(report.totals.byState).toEqual({
      selected: 0,
      skipped: 1,
      succeeded: 5,
      empty: 2,
      failed: 1,
      "persist-failed": 1,
    });
    expect(report.totals.byMode).toEqual({ local: 3, global: 7 });
    expect(report.totals.requestAttempts).toBe(15);
    expect(report.totals.initialRequestCount).toBe(14);
    expect(report.totals.retryCount).toBe(1);
    expect(report.totals.retryAfter429Count).toBe(1);
    expect(report.totals.listRequestCount).toBe(10);
    expect(report.totals.pageRequestCount).toBe(3);
    expect(report.totals.detailRequestCount).toBe(2);
    expect(report.totals.persistedCount).toBe(9);
    expect(report.totals.upsertFailureCount).toBe(1);
    expect(report.totals.unpersistedJobIdCount).toBe(1);
    expect(report.totals.partialPersistAttempts).toBe(1);
    expect(report.totals.recordedNewCount).toBe(7);
    expect(report.totals.confirmedNewCount).toBe(5);
    expect(report.totals.confirmedNewDeCount).toBe(4);
    expect(report.totals.confirmedNewStudentCount).toBe(1);
    expect(report.totals.confirmedNewDeStudentCount).toBe(1);
    expect(report.totals.legacyExcludedNewJobIdCount).toBe(1);
    expect(report.totals.unresolvedNewJobIdCount).toBe(1);
    expect(report.totals.duplicateNewJobIdCount).toBe(0);
    expect(report.totals.newPerAttempt).toBeCloseTo(5 / 10);
    expect(report.totals.newDePerRequest).toBeCloseTo(4 / 15);
    expect(report.totals.newStudentPerRequest).toBeCloseTo(1 / 15);
    expect(report.totals.reconciliation).toMatchObject({
      requestAttemptsMinusInitialAndRetry: 0,
      requestAttemptsMinusKindCounts: 0,
      lineageEnabledAttempts: 10,
      lineageDisabledAttempts: 0,
      normalizedMinusPersistedMinusUpsertFailure: 0,
      persistedMinusRecordedOutcomesForLineageEnabled: 0,
      unpersistedIdCountMinusUpsertFailure: 0,
      partialPersistAttempts: 1,
      unpersistedJobIdCount: 1,
    });
    expect(report.evidenceGate.met).toBe(false);
    expect(report.evidenceGate.completeRotationCount).toBe(2);
    expect(report.evidenceGate.windowSatisfied).toBe(true);
    expect(report.evidenceGate.rotationsSatisfied).toBe(false);
    expect(report.evidenceGate.reasons).toContain(
      "Complete cursor rotations 2; 4 are required.",
    );
    expect(report.insights.join("\n")).toContain("Evidence gate unmet");
    expect(report.insights.join("\n")).toContain("legacy or null-first-seen");
    expect(report.insights.join("\n")).toContain("Historical 33-run snapshot");
  });

  it("computes provider posted-to-first-seen latency distributions with exclusions", () => {
    const latency = buildFixtureReport().firstSeenLatency;

    expect(latency.sampleCount).toBe(3);
    expect(latency.excludedLegacyBasisCount).toBe(1);
    expect(latency.excludedNullFirstSeenCount).toBe(0);
    expect(latency.excludedMissingPostingCount).toBe(1);
    expect(latency.excludedDateUnknownCount).toBe(1);
    expect(latency.excludedMissingProviderDateCount).toBe(1);
    expect(latency.minMs).toBe(2 * HOUR_MS);
    expect(latency.medianMs).toBe(12 * HOUR_MS);
    expect(latency.maxMs).toBe(12 * HOUR_MS);
    expect(latency.p25Ms).toBe(7 * HOUR_MS);
    expect(latency.p75Ms).toBe(12 * HOUR_MS);
    expect(latency.p90Ms).toBe(12 * HOUR_MS);
    expect(latency.averageMs).toBe(31_200_000);
    expect(latency.buckets).toEqual([
      { label: "<=1h", maxMs: HOUR_MS, count: 0 },
      { label: "<=24h", maxMs: DAY_MS, count: 3 },
      { label: "<=7d", maxMs: 7 * DAY_MS, count: 0 },
      { label: "<=30d", maxMs: 30 * DAY_MS, count: 0 },
      { label: ">30d", maxMs: null, count: 0 },
    ]);
  });
});
