import { describe, expect, it } from "vitest";
import {
  createSourceFetchAttemptDraft,
  settleSourceFetchAttempt,
} from "../cron/source-fetch-attempts";
import { finalizeSourceFetchAttempts } from "../cron/source-fetch-attempts-persistence";
import type { RawJobUpsertReport } from "../cron/upsert-raw-jobs";
import type { SourceFetchAttemptDraft } from "../cron/source-fetch-attempt-types";
import { createAtsRequestTelemetryCollector } from "../sources/ats/request-telemetry";
import type { RawJob } from "../types";

function makeDraft(companyId: string, jobs: RawJob[] = []): SourceFetchAttemptDraft {
  const collector = createAtsRequestTelemetryCollector();
  const draft = createSourceFetchAttemptDraft(
    {
      runId: "run-1",
      trigger: "manual",
      companyId,
      companyName: `Company ${companyId}`,
      atsType: "greenhouse",
      slug: `slug-${companyId}`,
      mode: "global",
      selectedAt: "2026-12-29T10:00:00.000Z",
    },
    collector.summary(),
  );
  draft.startedAt = "2026-12-29T10:00:01.000Z";
  draft.completedAt = "2026-12-29T10:00:02.000Z";
  draft.durationMs = 1000;
  draft.state = "succeeded";
  draft.normalizedCount = jobs.length;
  draft.providerRawCount = jobs.length;
  draft.jobs = jobs;
  return draft;
}

function rawJob(id: string, overrides: Partial<RawJob> = {}): RawJob {
  return {
    id,
    title: "Frontend Engineer",
    company: "Company",
    location: "Berlin, Germany",
    country: "Germany",
    country_flag: "DE",
    url: `https://example.com/${id}`,
    description: "React TypeScript",
    posted_at: "2026-12-20T10:00:00.000Z",
    fetched_at: "2026-12-21T10:00:00.000Z",
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Company",
    ats_type: "greenhouse",
    created_at: "2026-12-21T10:00:00.000Z",
    country_code: "DE",
    employment_types: ["working_student"],
    ...overrides,
  };
}

function report(
  outcomes: RawJobUpsertReport["outcomes"],
  nonPersistedIds: string[] = [],
  lineageEnabled = true,
): RawJobUpsertReport {
  return { errors: [], outcomes, nonPersistedIds, lineageEnabled };
}

describe("source fetch attempt settlement and reconciliation", () => {
  it("keeps valid empty distinct from failure, abort, and counted provider rows", () => {
    const empty = makeDraft("empty");
    const emptyCollector = createAtsRequestTelemetryCollector();
    settleSourceFetchAttempt(
      empty,
      emptyCollector,
      { jobs: [], error: null },
      false,
      Date.now() - 5,
    );
    expect(empty.state).toBe("empty");
    expect(empty.validEmptyCount).toBe(1);

    const failed = makeDraft("failed");
    settleSourceFetchAttempt(
      failed,
      createAtsRequestTelemetryCollector(),
      { jobs: [], error: "HTTP 500", rawCount: 0 },
      false,
      Date.now() - 5,
    );
    expect(failed.state).toBe("failed");
    expect(failed.validEmptyCount).toBe(0);
    expect(failed.errorClass).toBe("http_error");

    const aborted = makeDraft("aborted");
    settleSourceFetchAttempt(
      aborted,
      createAtsRequestTelemetryCollector(),
      { jobs: [], error: null, rawCount: 0 },
      true,
      Date.now() - 5,
    );
    expect(aborted.state).toBe("failed");
    expect(aborted.errorClass).toBe("aborted");
    expect(aborted.validEmptyCount).toBe(0);

    const counted = makeDraft("counted");
    settleSourceFetchAttempt(
      counted,
      createAtsRequestTelemetryCollector(),
      { jobs: [rawJob("j1")], error: null, rawCount: 5 },
      false,
      Date.now() - 5,
    );
    expect(counted.state).toBe("succeeded");
    expect(counted.providerRawCount).toBe(5);
    expect(counted.normalizedCount).toBe(1);
  });

  it("reconciles new + changed + unchanged = persisted and records posting facets", () => {
    const draft = makeDraft("ok", [
      rawJob("de-student"),
      rawJob("plain", { country_code: "US", country: "US", employment_types: ["full_time"] }),
      rawJob("changed", { country_code: "GB", employment_types: [] }),
      rawJob("same", { country_code: "US", employment_types: [] }),
    ]);
    const [record] = finalizeSourceFetchAttempts(
      [draft],
      report([
        { id: "de-student", outcome: "inserted" },
        { id: "plain", outcome: "inserted" },
        { id: "changed", outcome: "changed" },
        { id: "same", outcome: "unchanged" },
      ]),
    );

    expect(record.state).toBe("succeeded");
    expect(record.persistedCount).toBe(4);
    expect(record.newCount).toBe(2);
    expect(record.changedCount).toBe(1);
    expect(record.unchangedCount).toBe(1);
    expect(record.newCount + record.changedCount + record.unchangedCount).toBe(
      record.persistedCount,
    );
    expect(record.newDeCount).toBe(1);
    expect(record.newStudentCount).toBe(1);
    expect(record.newDeStudentCount).toBe(1);
    expect(record.newJobIds).toEqual(["de-student", "plain"]);
    expect(record.upsertFailureCount).toBe(0);
    expect(record.partialPersist).toBe(false);
  });

  it("excludes returned-but-not-persisted jobs from persisted rows and new yield", () => {
    const draft = makeDraft("partial", [
      rawJob("persisted-new"),
      rawJob("persisted-same", { country_code: "US", employment_types: [] }),
      rawJob("returned-new-de-student"),
      rawJob("returned-failed"),
    ]);
    const [record] = finalizeSourceFetchAttempts(
      [draft],
      report(
        [
          { id: "persisted-new", outcome: "inserted" },
          { id: "persisted-same", outcome: "unchanged" },
        ],
        ["returned-new-de-student", "returned-failed"],
      ),
    );

    expect(record.normalizedCount).toBe(4);
    expect(record.state).toBe("persist-failed");
    expect(record.persistedCount).toBe(2);
    expect(record.newCount).toBe(1);
    expect(record.changedCount).toBe(0);
    expect(record.unchangedCount).toBe(1);
    expect(record.upsertFailureCount).toBe(2);
    expect(record.partialPersist).toBe(true);
    expect(record.unpersistedJobIds).toEqual(["returned-new-de-student", "returned-failed"]);
    expect(record.newJobIds).toEqual(["persisted-new"]);
    expect(record.newDeCount).toBe(1);
    expect(record.newStudentCount).toBe(1);
    expect(record.newDeStudentCount).toBe(1);
    expect(record.newJobIds).not.toContain("returned-new-de-student");
    expect(record.newCount + record.changedCount + record.unchangedCount).toBe(
      record.persistedCount,
    );
  });

  it("marks a fully failed upsert as persist-failed with zero new yield", () => {
    const [record] = finalizeSourceFetchAttempts(
      [makeDraft("all-failed", [rawJob("job-1")])],
      report([], ["job-1"]),
    );
    expect(record.state).toBe("persist-failed");
    expect(record.persistedCount).toBe(0);
    expect(record.upsertFailureCount).toBe(1);
    expect(record.partialPersist).toBe(false);
    expect(record.newCount).toBe(0);
    expect(record.unpersistedJobIds).toEqual(["job-1"]);
  });
});

describe("source fetch attempt reconciliation edge cases", () => {
  it("counts a shared canonical posting as new once across tasks", () => {
    const shared = rawJob("shared-de-student");
    const first = makeDraft("first", [shared]);
    const second = makeDraft("second", [shared]);
    const records = finalizeSourceFetchAttempts(
      [first, second],
      report([{ id: "shared-de-student", outcome: "inserted" }]),
    );

    expect(records[0].newCount).toBe(1);
    expect(records[0].persistedCount).toBe(1);
    expect(records[1].newCount).toBe(0);
    expect(records[1].unchangedCount).toBe(1);
    expect(records[1].persistedCount).toBe(1);
    expect(records.reduce((sum, row) => sum + row.newDeStudentCount, 0)).toBe(1);
  });

  it("preserves an unfinished selected state as one selected fact", () => {
    const draft = makeDraft("selected");
    draft.state = "selected";
    draft.startedAt = null;
    draft.completedAt = null;
    draft.durationMs = null;
    const [record] = finalizeSourceFetchAttempts([draft], report([]));
    expect(record.state).toBe("selected");
    expect(record.persistedCount).toBe(0);
    expect(record.validEmptyCount).toBe(0);
  });

  it("preserves legacy lineage-disabled rows without fabricating outcome facets", () => {
    const [record] = finalizeSourceFetchAttempts(
      [makeDraft("legacy", [rawJob("job-1"), rawJob("job-2")])],
      report([], [], false),
    );
    expect(record.lineageEnabled).toBe(false);
    expect(record.state).toBe("succeeded");
    expect(record.persistedCount).toBe(2);
    expect(record.newCount).toBe(0);
    expect(record.newDeCount).toBe(0);
  });

  it("resolves lineage outcomes through the legacy input-to-resolved id map", () => {
    const [record] = finalizeSourceFetchAttempts(
      [makeDraft("legacy-map", [rawJob("canonical-input")])],
      {
        ...report([{ id: "legacy_resolved", outcome: "changed" }]),
        inputIdToResolvedId: { "canonical-input": "legacy_resolved" },
      },
    );
    expect(record.state).toBe("succeeded");
    expect(record.persistedCount).toBe(1);
    expect(record.changedCount).toBe(1);
    expect(record.upsertFailureCount).toBe(0);
    expect(record.unpersistedJobIds).toEqual([]);
  });

  it("merges duplicate cross-chunk outcomes preferring inserted over unchanged", () => {
    const shared = rawJob("shared-job");
    const first = makeDraft("first", [shared]);
    const second = makeDraft("second", [shared]);
    const records = finalizeSourceFetchAttempts(
      [first, second],
      report([
        { id: "shared-job", outcome: "unchanged" },
        { id: "shared-job", outcome: "inserted" },
      ]),
    );
    expect(records[0].newCount).toBe(1);
    expect(records[0].newJobIds).toEqual(["shared-job"]);
    expect(records[1].unchangedCount).toBe(1);
    expect(records.reduce((sum, row) => sum + row.newCount, 0)).toBe(1);
    expect(records.reduce((sum, row) => sum + row.persistedCount, 0)).toBe(2);
  });
});
