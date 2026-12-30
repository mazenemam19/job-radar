import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import profileFixture from "./fixtures/student-attribution/profile-settings.json";

vi.mock("../ats-bridge", () => ({ fetchCompany: vi.fn() }));

import type { ATSCompanyRow, RawJob, ResolvedSettings } from "../types";

function companyRow(id: string, overrides: Partial<ATSCompanyRow> = {}): ATSCompanyRow {
  return {
    id,
    name: `Company ${id}`,
    ats: "greenhouse",
    slug: `slug-${id}`,
    country: "DE",
    country_flag: "DE",
    city: "Berlin",
    pipeline_local: false,
    pipeline_global: true,
    is_active: true,
    is_featured: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

function rawJob(id: string): RawJob {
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
  };
}

const FAR_DEADLINE = Date.now() + 60_000;
const FAR_CUTOFF = Date.now() + 120_000;
const TELEMETRY_ON = { runId: "run-test", trigger: "manual", telemetryEnabled: true } as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.SOURCE_FETCH_TELEMETRY_ENABLED;
  vi.resetModules();
});

describe("source fetch attempts per selected task", () => {
  it("records one fact per selected task for succeeded, empty, failed and skipped outcomes", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);
    const { fetchCompany } = await import("../ats-bridge");
    const { fetchAllCompanyJobs } = await import("../cron/fetch-jobs");
    const companies = ["c0", "c1", "c2", "c3", "c4"].map((id, index) =>
      companyRow(id, { created_at: `2025-01-0${index + 1}T00:00:00Z` }),
    );

    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => {
      vi.setSystemTime(Date.now() + 2000);
      if (row.id === "c0") {
        return { company: row.name, mode, jobs: [rawJob("j1")], error: null, rawCount: 1 };
      }
      if (row.id === "c1") {
        return { company: row.name, mode, jobs: [], error: null, rawCount: 0 };
      }
      return { company: row.name, mode, jobs: [], error: "HTTP 500", rawCount: 0 };
    });

    const result = await fetchAllCompanyJobs(companies, start + 5000, start + 60_000, 5, TELEMETRY_ON);

    expect(fetchCompany).toHaveBeenCalledTimes(3);
    expect(result.attempts).toHaveLength(5);
    const states = result.attempts.map((attempt) => attempt.state);
    expect(states).toEqual(["succeeded", "empty", "failed", "skipped", "skipped"]);
    expect(result.attempts.map((attempt) => `${attempt.companyId}:${attempt.mode}`)).toEqual([
      "c0:global",
      "c1:global",
      "c2:global",
      "c3:global",
      "c4:global",
    ]);

    const [succeeded, empty, failed, skipped] = result.attempts;
    expect(succeeded).toMatchObject({
      runId: "run-test",
      trigger: "manual",
      providerRawCount: 1,
      normalizedCount: 1,
      validEmptyCount: 0,
      errorClass: null,
    });
    expect(succeeded.startedAt).not.toBeNull();
    expect(succeeded.completedAt).not.toBeNull();
    expect(succeeded.durationMs).toBeGreaterThanOrEqual(0);
    expect(empty).toMatchObject({ state: "empty", validEmptyCount: 1, errorClass: null });
    expect(empty.durationMs).toBeGreaterThanOrEqual(0);
    expect(empty.requestTelemetry.requestAttempts).toBe(0);
    expect(failed).toMatchObject({ state: "failed", validEmptyCount: 0, errorClass: "http_error" });
    expect(failed.durationMs).toBeGreaterThanOrEqual(0);
    expect(failed.requestTelemetry.requestAttempts).toBe(0);
    expect(failed.errorMessage).toBe("HTTP 500");
    expect(skipped).toMatchObject({
      state: "skipped",
      startedAt: null,
      validEmptyCount: 0,
      errorClass: "skipped_time_budget",
    });
    expect(skipped.completedAt).not.toBeNull();
    expect(result.attempts.filter((attempt) => attempt.state === "empty")).toHaveLength(1);
  });

  it("attributes safeFetch work to the active task and measures started-task latency", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => JSON.stringify({ jobs: [] }),
      }),
    );
    const { fetchCompany } = await import("../ats-bridge");
    const { safeFetch } = await import("../sources/ats/http");
    const { fetchAllCompanyJobs } = await import("../cron/fetch-jobs");
    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => {
      await safeFetch("https://boards-api.greenhouse.io/v1/boards/acme/jobs");
      return { company: row.name, mode, jobs: [rawJob("j-safe")], error: null, rawCount: 1 };
    });

    const pending = fetchAllCompanyJobs(
      [companyRow("safe")],
      FAR_DEADLINE,
      FAR_CUTOFF,
      40,
      { ...TELEMETRY_ON, runId: "run-requests" },
    );
    await vi.runAllTimersAsync();
    const result = await pending;
    const attempt = result.attempts[0];

    expect(attempt.state).toBe("succeeded");
    expect(attempt.requestTelemetry.requestAttempts).toBe(1);
    expect(attempt.requestTelemetry.initialRequestCount).toBe(1);
    expect(attempt.requestTelemetry.listRequestCount).toBe(1);
    expect(attempt.requestTelemetry.statusClassCounts["2xx"]).toBe(1);
    expect(attempt.requestTelemetry.requestDurationMs).toBeGreaterThanOrEqual(0);
    expect(attempt.startedAt).not.toBeNull();
    expect(attempt.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("records an aborted task as failed aborted rather than a phantom valid empty", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);
    const { fetchCompany } = await import("../ats-bridge");
    const { fetchAllCompanyJobs } = await import("../cron/fetch-jobs");
    vi.mocked(fetchCompany).mockImplementation(async (row, mode, signal) => {
      void row;
      void mode;
      await new Promise<void>((resolve) => {
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      return { company: "Company stuck", mode: "global", jobs: [], error: null, rawCount: 0 };
    });

    const pending = fetchAllCompanyJobs(
      [companyRow("stuck")],
      start + 60_000,
      start + 1000,
      40,
      TELEMETRY_ON,
    );
    await vi.advanceTimersByTimeAsync(1000);
    const result = await pending;
    const attempt = result.attempts[0];

    expect(attempt.state).toBe("failed");
    expect(attempt.errorClass).toBe("aborted");
    expect(attempt.validEmptyCount).toBe(0);
    expect(attempt.startedAt).not.toBeNull();
    expect(attempt.completedAt).not.toBeNull();
    expect(attempt.durationMs).toBeGreaterThanOrEqual(0);
  });

});

describe("source fetch telemetry controls and side-effect boundaries", () => {
  it("parses the independent telemetry env flag", async () => {
    const { isSourceFetchTelemetryEnabled } = await import("../cron/source-fetch-attempt-types");
    expect(isSourceFetchTelemetryEnabled(undefined)).toBe(true);
    expect(isSourceFetchTelemetryEnabled("true")).toBe(true);
    expect(isSourceFetchTelemetryEnabled("false")).toBe(false);
    expect(isSourceFetchTelemetryEnabled("0")).toBe(false);
    expect(isSourceFetchTelemetryEnabled("OFF")).toBe(false);
    expect(isSourceFetchTelemetryEnabled("no")).toBe(false);
  });

  it("keeps cursor task identity and order unchanged with telemetry disabled", async () => {
    const companies = ["c0", "c1", "c2"].map((id, index) =>
      companyRow(id, { created_at: `2025-01-0${index + 1}T00:00:00Z` }),
    );

    async function runTwoBatches(envValue: string | undefined) {
      vi.resetModules();
      if (envValue === undefined) delete process.env.SOURCE_FETCH_TELEMETRY_ENABLED;
      else process.env.SOURCE_FETCH_TELEMETRY_ENABLED = envValue;
      const { fetchCompany } = await import("../ats-bridge");
      const { fetchAllCompanyJobs } = await import("../cron/fetch-jobs");
      const dispatched: string[] = [];
      vi.mocked(fetchCompany).mockImplementation(async (row, mode) => {
        dispatched.push(`${row.id}:${mode}`);
        return { company: row.name, mode, jobs: [], error: null, rawCount: 0 };
      });
      await fetchAllCompanyJobs(companies, FAR_DEADLINE, FAR_CUTOFF, 2, {
        runId: "run-cursor",
        trigger: "manual",
      });
      await fetchAllCompanyJobs(companies, FAR_DEADLINE, FAR_CUTOFF, 2, {
        runId: "run-cursor",
        trigger: "manual",
      });
      return { dispatched };
    }

    const enabled = await runTwoBatches(undefined);
    const disabled = await runTwoBatches("false");

    expect(enabled.dispatched).toEqual(["c0:global", "c1:global", "c2:global", "c0:global"]);
    expect(disabled.dispatched).toEqual(enabled.dispatched);
  });

  it("creates no ATS request on a dashboard feed build", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
    const { buildFeed } = await import("../dashboard-route");
    const { recordAtsRequestAttempt } = await import("../sources/ats/request-telemetry");
    const settings = profileFixture.settings as unknown as ResolvedSettings;
    const funnel = {
      total_fetched: 0,
      after_date_filter: 0,
      after_workplace_filter: 0,
      after_employment_filter: 0,
      after_source_country_filter: 0,
      after_location_filter: 0,
    };
    recordAtsRequestAttempt({
      url: "https://boards-api.greenhouse.io/v1/boards/acme/jobs",
      initial: true,
      retriedAfter429: false,
      status: 200,
    });
    await buildFeed([], funnel, settings, null, "user-1", {} as never);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
