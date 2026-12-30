import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSourceFetchTelemetryReport } from "../source-fetch-telemetry-report";
import type {
  SourceYieldPostingFact,
  SourceYieldTotals,
  SourceYieldWindowDays,
  SourceYieldWindowSummary,
} from "../source-fetch-telemetry-report-types";
import type { SourceFetchAttemptRecord } from "../cron/source-fetch-attempt-types";

const SNAPSHOT = "2026-12-30T00:00:00.000Z";
const SNAPSHOT_MS = Date.parse(SNAPSHOT);

function daysAgo(days: number): string {
  return new Date(SNAPSHOT_MS - days * 86_400_000).toISOString();
}

function windowTotals(
  windows: SourceYieldWindowSummary[],
  days: SourceYieldWindowDays,
): SourceYieldTotals {
  const window = windows.find((candidate) => candidate.days === days);
  if (!window) throw new Error(`missing window ${days}`);
  return window.totals;
}

function attempt(
  overrides: Partial<SourceFetchAttemptRecord> & {
    runId: string;
    companyId: string;
    selectedAt: string;
  },
): SourceFetchAttemptRecord {
  const { runId, companyId, selectedAt, ...rest } = overrides;
  return {
    runId,
    companyId,
    selectedAt,
    trigger: "manual",
    companyName: `Company ${companyId}`,
    atsType: "greenhouse",
    slug: `slug-${companyId}`,
    mode: "global",
    state: "succeeded",
    startedAt: selectedAt,
    completedAt: selectedAt,
    durationMs: 100,
    errorClass: null,
    errorMessage: null,
    cooldownBlocked: false,
    budgetExceeded: false,
    providerRawCount: 0,
    normalizedCount: 0,
    validEmptyCount: 0,
    requestAttempts: 0,
    initialRequestCount: 0,
    retryCount: 0,
    retryAfter429Count: 0,
    listRequestCount: 0,
    pageRequestCount: 0,
    detailRequestCount: 0,
    cacheHitDetailCount: 0,
    requestDurationMs: 0,
    statusClassCounts: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, "429": 0, network: 0, aborted: 0 },
    persistedCount: 0,
    upsertFailureCount: 0,
    lineageEnabled: true,
    newCount: 0,
    changedCount: 0,
    unchangedCount: 0,
    newDeCount: 0,
    newStudentCount: 0,
    newDeStudentCount: 0,
    partialPersist: false,
    newJobIds: [],
    unpersistedJobIds: [],
    ...rest,
  };
}

function fixtureAttempts(): SourceFetchAttemptRecord[] {
  return [
    attempt({
      runId: "run-a1",
      companyId: "a",
      selectedAt: daysAgo(20),
      durationMs: 100,
      requestAttempts: 4,
      listRequestCount: 3,
      detailRequestCount: 1,
      persistedCount: 2,
      newCount: 2,
      newDeCount: 1,
      newStudentCount: 1,
      newDeStudentCount: 1,
      newJobIds: ["job-latency", "job-missing"],
    }),
    attempt({
      runId: "run-a2",
      companyId: "a",
      selectedAt: daysAgo(10),
      durationMs: 200,
      requestAttempts: 2,
      listRequestCount: 2,
      persistedCount: 1,
      newCount: 1,
      newJobIds: ["job-unknown-date"],
    }),
    attempt({
      runId: "run-a3",
      companyId: "a",
      selectedAt: daysAgo(3),
      state: "empty",
      validEmptyCount: 1,
      durationMs: 50,
      requestAttempts: 1,
      listRequestCount: 1,
    }),
    attempt({
      runId: "run-a4",
      companyId: "a",
      selectedAt: daysAgo(1),
      state: "empty",
      validEmptyCount: 1,
      durationMs: 70,
      requestAttempts: 1,
      listRequestCount: 1,
    }),
    attempt({
      runId: "run-b1",
      companyId: "b",
      selectedAt: daysAgo(2),
      state: "failed",
      errorClass: "http_error",
      durationMs: 30,
      requestAttempts: 1,
    }),
    attempt({
      runId: "run-b2",
      companyId: "b",
      selectedAt: daysAgo(1),
      state: "persist-failed",
      persistedCount: 1,
      unchangedCount: 1,
      upsertFailureCount: 1,
      partialPersist: true,
      unpersistedJobIds: ["failed-job"],
      durationMs: 40,
      requestAttempts: 1,
    }),
    attempt({
      runId: "run-future",
      companyId: "a",
      selectedAt: new Date(SNAPSHOT_MS + 86_400_000).toISOString(),
      persistedCount: 100,
      newCount: 100,
      newDeCount: 100,
      newStudentCount: 100,
      newDeStudentCount: 100,
    }),
  ];
}

function fixturePostings(): SourceYieldPostingFact[] {
  return [
    {
      jobId: "job-latency",
      postedAt: "2026-12-28T00:00:00.000Z",
      firstSeenAt: "2026-12-29T00:00:00.000Z",
      dateUnknown: false,
    },
    {
      jobId: "job-unknown-date",
      postedAt: "2026-12-28T00:00:00.000Z",
      firstSeenAt: "2026-12-29T00:00:00.000Z",
      dateUnknown: true,
    },
  ];
}

describe("source fetch telemetry report", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("freezes rolling 7/28-day yield, streaks, duration and first-seen latency", () => {
    const report = buildSourceFetchTelemetryReport({
      generatedAt: SNAPSHOT,
      snapshotAt: SNAPSHOT,
      attempts: fixtureAttempts(),
      postings: fixturePostings(),
    });

    expect(report.reportVersion).toBe(1);
    expect(report.readOnly).toBe(true);
    expect(report.snapshotAt).toBe(SNAPSHOT);
    expect(report.windowsDays).toEqual([7, 28]);
    expect(report.tasks.map((task) => `${task.companyId}:${task.mode}`)).toEqual([
      "a:global",
      "b:global",
    ]);

    const taskA = report.tasks[0];
    expect(taskA.attemptCount).toBe(4);
    expect(taskA.lastAttempt).toMatchObject({ runId: "run-a4", state: "empty" });
    expect(taskA.emptyStreak).toBe(2);
    expect(taskA.errorStreak).toBe(0);
    expect(taskA.duration).toEqual({ lastStartedDurationMs: 70, averageDurationMs: 105, maxDurationMs: 200 });
    expect(taskA.providerPostedToFirstSeenLatency).toEqual({
      sampleCount: 1,
      excludedDateUnknownCount: 1,
      excludedMissingTimestampCount: 1,
      minMs: 86_400_000,
      medianMs: 86_400_000,
      maxMs: 86_400_000,
      averageMs: 86_400_000,
    });

    const weekA = windowTotals(taskA.windows, 7);
    const monthA = windowTotals(taskA.windows, 28);
    expect(weekA.attempts).toBe(2);
    expect(weekA.newCount).toBe(0);
    expect(weekA.newPerAttempt).toBe(0);
    expect(monthA.attempts).toBe(4);
    expect(monthA.newCount).toBe(3);
    expect(monthA.newDeCount).toBe(1);
    expect(monthA.newStudentCount).toBe(1);
    expect(monthA.newDeStudentCount).toBe(1);
    expect(monthA.requestAttempts).toBe(8);
    expect(monthA.newPerAttempt).toBeCloseTo(3 / 4);
    expect(monthA.newPerRequest).toBeCloseTo(3 / 8);
    expect(monthA.newDePerRequest).toBeCloseTo(1 / 8);

    const taskB = report.tasks[1];
    expect(taskB.lastAttempt).toMatchObject({ runId: "run-b2", state: "persist-failed" });
    expect(taskB.emptyStreak).toBe(0);
    expect(taskB.errorStreak).toBe(2);
    expect(report.summary.taskCount).toBe(2);
    expect(windowTotals(report.summary.windows, 7).attempts).toBe(4);
  });

  it("is deterministic, snapshot-frozen, and does not rank or reorder sources by yield", () => {
    const attempts = [
      ...fixtureAttempts(),
      attempt({
        runId: "run-z",
        companyId: "z",
        selectedAt: daysAgo(1),
        persistedCount: 99,
        newCount: 99,
        newDeCount: 99,
        newStudentCount: 99,
        newDeStudentCount: 99,
      }),
    ];
    const reportA = buildSourceFetchTelemetryReport({
      generatedAt: SNAPSHOT,
      snapshotAt: SNAPSHOT,
      attempts,
      postings: fixturePostings(),
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2031-01-01T00:00:00.000Z"));
    const reportB = buildSourceFetchTelemetryReport({
      generatedAt: SNAPSHOT,
      snapshotAt: SNAPSHOT,
      attempts: [...attempts].reverse(),
      postings: [...fixturePostings()].reverse(),
    });

    expect(JSON.stringify(reportB)).toBe(JSON.stringify(reportA));
    expect(attempts).toHaveLength(8);
    expect(reportB.tasks.map((task) => task.companyId)).toEqual(["a", "b", "z"]);
    expect(() =>
      buildSourceFetchTelemetryReport({
        generatedAt: "not-a-date",
        attempts,
      }),
    ).toThrow("valid snapshot timestamp");
  });
});
