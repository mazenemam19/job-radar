import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const mockDb = { from: vi.fn(), rpc: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

vi.mock("../ats-bridge", () => ({ fetchCompany: vi.fn() }));
vi.mock("../cron/prune-raw-jobs", () => ({
  pruneStaleUntrackedRawJobs: vi.fn().mockResolvedValue({
    ok: true,
    deletedCount: 0,
    cutoff: "2026-08-09T12:00:00.000Z",
  }),
}));
vi.mock("../cron/send-scan-notifications", () => ({
  sendScanNotifications: vi.fn().mockResolvedValue({ emailResults: [], errors: [] }),
}));

import { fetchCompany } from "../ats-bridge";
import type { ATSCompanyRow, RawJob } from "../types";

interface InsertedRow {
  table: string;
  payload: unknown;
}

const inserts: InsertedRow[] = [];
let failAttemptInsert: "error" | "throw" | null = null;

function makeChain(table: string, data: unknown = null) {
  const resolve = () => Promise.resolve({ data, error: null });
  const self: Record<string, unknown> = {};
  self.select = vi.fn().mockReturnValue(self);
  self.eq = vi.fn().mockReturnValue(self);
  self.neq = vi.fn().mockReturnValue(self);
  self.in = vi.fn().mockReturnValue(self);
  self.order = vi.fn().mockReturnValue(self);
  self.limit = vi.fn().mockReturnValue(self);
  self.single = vi.fn().mockImplementation(resolve);
  self.update = vi.fn().mockReturnValue(self);
  self.upsert = vi.fn().mockImplementation(resolve);
  self.insert = vi.fn().mockImplementation((payload: unknown) => {
    inserts.push({ table, payload });
    if (table === "source_fetch_attempts" && failAttemptInsert === "throw") {
      throw new Error("telemetry write threw");
    }
    if (table === "source_fetch_attempts" && failAttemptInsert === "error") {
      return Promise.resolve({ data: null, error: { message: "table missing" } });
    }
    return Promise.resolve({ data: null, error: null });
  });
  self.then = (
    onfulfilled?: ((value: { data: unknown; error: unknown }) => unknown) | null,
    onrejected?: ((reason: unknown) => unknown) | null,
  ) => resolve().then(onfulfilled ?? undefined, onrejected ?? undefined);
  return self;
}

function makeCompanyRow(): ATSCompanyRow {
  return {
    id: "comp-1",
    name: "Test Corp",
    ats: "greenhouse",
    slug: "testcorp",
    country: "DE",
    country_flag: "DE",
    city: "Berlin",
    pipeline_local: false,
    pipeline_global: true,
    is_active: true,
    is_featured: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
  };
}

function makeRawJob(id: string): RawJob {
  return {
    id,
    title: "Frontend Engineer",
    company: "Test Corp",
    location: "Berlin, Germany",
    country: "Germany",
    country_flag: "DE",
    url: `https://example.com/${id}`,
    description: "React TypeScript",
    posted_at: "2026-12-20T00:00:00.000Z",
    fetched_at: "2026-12-21T00:00:00.000Z",
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Test Corp",
    ats_type: "greenhouse",
    created_at: "2026-12-21T00:00:00.000Z",
    country_code: "DE",
    employment_types: ["working_student"],
  };
}

function insertsFor(table: string): unknown[] {
  return inserts.filter((entry) => entry.table === table).map((entry) => entry.payload);
}

beforeEach(() => {
  vi.clearAllMocks();
  inserts.length = 0;
  failAttemptInsert = null;
  delete process.env.SOURCE_FETCH_TELEMETRY_ENABLED;
  delete process.env.RAW_JOB_LINEAGE_ENABLED;
  mockDb.rpc.mockImplementation(async (name: string, args: { p_rows?: { id: string }[] }) => {
    if (name !== "jr_upsert_raw_jobs") return { data: null, error: null };
    return {
      data: (args.p_rows ?? []).map((row) => ({ job_id: row.id, outcome: "inserted" })),
      error: null,
    };
  });
  mockDb.from.mockImplementation((table: string) => {
    if (table === "ats_companies") return makeChain(table, [makeCompanyRow()]);
    return makeChain(table);
  });
  vi.mocked(fetchCompany).mockResolvedValue({
    company: "Test Corp",
    mode: "global",
    jobs: [makeRawJob("job-1")],
    error: null,
    rawCount: 1,
  });
});

afterEach(() => {
  delete process.env.SOURCE_FETCH_TELEMETRY_ENABLED;
  vi.restoreAllMocks();
});

describe("runner source fetch attempt telemetry", () => {
  it("persists one attempt fact sharing the run id with cron logs and reports overhead", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { runCronJob } = await import("../runner");

    const result = await runCronJob("manual", { runId: "run-shared" });

    const attemptPayloads = insertsFor("source_fetch_attempts");
    expect(attemptPayloads).toHaveLength(1);
    const rows = attemptPayloads[0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      run_id: "run-shared",
      trigger: "manual",
      company_id: "comp-1",
      company_name: "Test Corp",
      ats_type: "greenhouse",
      slug: "testcorp",
      mode: "global",
      state: "succeeded",
      provider_raw_count: 1,
      normalized_count: 1,
      valid_empty_count: 0,
      persisted_count: 1,
      new_count: 1,
      changed_count: 0,
      unchanged_count: 0,
      new_de_count: 1,
      new_student_count: 1,
      new_de_student_count: 1,
      new_job_ids: ["job-1"],
      unpersisted_job_ids: [],
      lineage_enabled: true,
    });
    expect(result.source_health["Test Corp:global"].fetched).toBe(1);

    const cronLogs = insertsFor("cron_logs_v2") as Array<Record<string, unknown>>;
    expect(cronLogs).toHaveLength(1);
    expect(cronLogs[0].run_id).toBe(rows[0].run_id);
    expect(result.source_attempt_telemetry).toMatchObject({
      enabled: true,
      attempt_count: 1,
    });
    expect(result.source_attempt_telemetry?.db_ms).toBeGreaterThanOrEqual(0);
    expect(result.source_attempt_telemetry?.overhead_ms).toBeGreaterThanOrEqual(0);
    expect(result.source_attempt_telemetry?.logging_ms).toBeGreaterThanOrEqual(0);
    expect(
      logSpy.mock.calls.some((call) =>
        String(call[0]).includes("[cron] source fetch attempts persisted: attempts=1"),
      ),
    ).toBe(true);
  });

  it("excludes returned-but-not-persisted jobs from persisted and new yield end-to-end", async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Test Corp",
      mode: "global",
      jobs: [makeRawJob("job-kept"), makeRawJob("job-lost")],
      error: null,
      rawCount: 2,
    });
    mockDb.rpc.mockImplementation(async (name: string, args: { p_rows?: { id: string }[] }) => {
      if (name !== "jr_upsert_raw_jobs") return { data: null, error: null };
      const rows = args.p_rows ?? [];
      return {
        data: rows
          .filter((row) => row.id === "job-kept")
          .map((row) => ({ job_id: row.id, outcome: "inserted" })),
        error: null,
      };
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { runCronJob } = await import("../runner");

    const result = await runCronJob("manual", { runId: "run-partial" });

    expect(result.total_fetched).toBe(2);
    const rows = insertsFor("source_fetch_attempts")[0] as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      state: "persist-failed",
      normalized_count: 2,
      persisted_count: 1,
      new_count: 1,
      new_de_count: 1,
      new_student_count: 1,
      new_de_student_count: 1,
      upsert_failure_count: 1,
      partial_persist: true,
      new_job_ids: ["job-kept"],
      unpersisted_job_ids: ["job-lost"],
    });
  });

  it("keeps response fetched volume separate from new discovery yield", async () => {
    mockDb.rpc.mockImplementation(async (name: string, args: { p_rows?: { id: string }[] }) => {
      if (name !== "jr_upsert_raw_jobs") return { data: null, error: null };
      return {
        data: (args.p_rows ?? []).map((row) => ({ job_id: row.id, outcome: "unchanged" })),
        error: null,
      };
    });
    const { runCronJob } = await import("../runner");

    const result = await runCronJob("manual", { runId: "run-unchanged" });

    expect(result.total_fetched).toBe(1);
    expect(result.source_health["Test Corp:global"].fetched).toBe(1);
    const rows = insertsFor("source_fetch_attempts")[0] as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      state: "succeeded",
      normalized_count: 1,
      persisted_count: 1,
      new_count: 0,
      unchanged_count: 1,
    });
  });

  it("never breaks scraping when the telemetry table write returns an error", async () => {
    failAttemptInsert = "error";
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { runCronJob } = await import("../runner");

    const result = await runCronJob("manual", { runId: "run-error" });

    expect(result.total_fetched).toBe(1);
    expect(result.warnings).toContain("Source fetch telemetry flush failed: table missing");
    expect(result.source_attempt_telemetry).toMatchObject({ enabled: true, attempt_count: 1 });
    expect(insertsFor("cron_logs_v2")).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith(
      "[source-fetch-attempts] insert failed:",
      "table missing",
    );
  });

  it("never breaks scraping when the telemetry write throws", async () => {
    failAttemptInsert = "throw";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { runCronJob } = await import("../runner");

    const result = await runCronJob("manual", { runId: "run-throw" });

    expect(result.total_fetched).toBe(1);
    expect(result.warnings).toContain("Source fetch telemetry flush failed: telemetry write threw");
    expect(result.source_attempt_telemetry).toMatchObject({ enabled: true, attempt_count: 1 });
  });

  it("disables telemetry independently through the env flag without changing scraping", async () => {
    process.env.SOURCE_FETCH_TELEMETRY_ENABLED = "off";
    const { runCronJob } = await import("../runner");

    const result = await runCronJob("manual", { runId: "run-disabled" });

    expect(result.total_fetched).toBe(1);
    expect(fetchCompany).toHaveBeenCalledTimes(1);
    expect(insertsFor("source_fetch_attempts")).toHaveLength(0);
    expect(result.source_attempt_telemetry).toEqual({
      enabled: false,
      attempt_count: 0,
      db_ms: 0,
      overhead_ms: 0,
      logging_ms: 0,
    });
    const cronLogs = insertsFor("cron_logs_v2") as Array<Record<string, unknown>>;
    expect(cronLogs[0].run_id).toBe("run-disabled");
  });
});
