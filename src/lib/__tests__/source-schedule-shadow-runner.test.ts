import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ATSCompanyRow, RawJob } from "../types";
import { DAY_MS, NOW, NOW_MS, shadowCompany } from "./source-schedule-fixtures";

interface Mutation {
  table: string;
  operation: string;
  payload: unknown;
}

interface RpcCall {
  name: string;
  args: unknown;
}

const state = {
  companies: [] as ATSCompanyRow[],
  stateRows: [] as unknown[],
  mutations: [] as Mutation[],
  rpcCalls: [] as RpcCall[],
  accessedTables: [] as string[],
  fetchCalls: [] as string[],
  shadowInsertFailure: null as "error" | "throw" | null,
};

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
    posted_at: NOW,
    fetched_at: NOW,
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Test Corp",
    ats_type: "greenhouse",
    created_at: NOW,
  };
}

function makeChain(table: string) {
  const data =
    table === "ats_companies"
      ? state.companies
      : table === "source_schedule_state"
        ? state.stateRows
        : table === "source_fetch_attempts" || table === "source_schedule_shadow_observations"
          ? []
          : table === "app_config"
            ? { dispatch_cursor: null, last_cron_at: null }
            : null;
  const resolve = () => Promise.resolve({ data, error: null });
  const self: Record<string, unknown> = {};
  for (const method of ["select", "eq", "neq", "in", "order", "range", "limit", "gte", "lte"]) {
    self[method] = vi.fn().mockReturnValue(self);
  }
  self.single = vi.fn().mockImplementation(resolve);
  self.insert = vi.fn((payload: unknown) => {
    state.mutations.push({ table, operation: "insert", payload });
    if (table === "source_schedule_shadow_observations") {
      if (state.shadowInsertFailure === "throw") throw new Error("shadow insert threw");
      if (state.shadowInsertFailure === "error") {
        return Promise.resolve({ data: null, error: { message: "shadow table missing" } });
      }
    }
    return resolve();
  });
  self.update = vi.fn((payload: unknown) => {
    state.mutations.push({ table, operation: "update", payload });
    return self;
  });
  self.upsert = vi.fn((payload: unknown) => {
    state.mutations.push({ table, operation: "upsert", payload });
    return resolve();
  });
  self.then = (
    onfulfilled?: ((value: { data: unknown; error: unknown }) => unknown) | null,
    onrejected?: ((reason: unknown) => unknown) | null,
  ) => resolve().then(onfulfilled ?? undefined, onrejected ?? undefined);
  return self;
}

const mockDb = {
  from: vi.fn((table: string) => {
    state.accessedTables.push(table);
    return makeChain(table);
  }),
  rpc: vi.fn(async (name: string, args: unknown) => {
    state.rpcCalls.push({ name, args });
    if (name !== "jr_upsert_raw_jobs") return { data: null, error: null };
    const rows = (args as { p_rows?: { id: string }[] }).p_rows ?? [];
    return {
      data: rows.map((row) => ({ job_id: row.id, outcome: "inserted" })),
      error: null,
    };
  }),
};

function stateRow(companyId: string, minutesAgo: number) {
  return {
    company_id: companyId,
    mode: "global",
    next_eligible_at: new Date(NOW_MS - minutesAgo * 60_000).toISOString(),
    due_class: "due",
    manual_override_kind: null,
    manual_override_until: null,
    manual_override_reason: null,
    manual_override_set_at: null,
    last_selected_at: null,
    last_started_at: null,
    last_completed_at: null,
    last_success_at: null,
    transient_failure_count: 0,
    hard_failure_count: 0,
    low_relevance_count: 0,
    review_state: "unreviewed",
    review_updated_at: null,
    fairness_cycle_key: null,
    schedule_score: null,
    cadence_class: "focus",
    priority_class: null,
    paused_until: null,
  };
}

function setupScenario() {
  state.companies = Array.from({ length: 45 }, (_, index) =>
    shadowCompany(`c${String(index).padStart(2, "0")}`, {
      created_at: new Date(Date.parse("2025-01-01T00:00:00.000Z") + index * DAY_MS).toISOString(),
    }),
  );
  state.stateRows = [40, 41, 42, 43, 44].map((index) =>
    stateRow(`c${String(index).padStart(2, "0")}`, 50 - (index - 40)),
  );
  state.mutations.length = 0;
  state.rpcCalls.length = 0;
  state.accessedTables.length = 0;
  state.fetchCalls.length = 0;
  state.shadowInsertFailure = null;
}

async function runScenario(input: {
  shadowEnabled: boolean;
  shadowInsertFailure?: "error" | "throw" | null;
}) {
  vi.clearAllMocks();
  setupScenario();
  state.shadowInsertFailure = input.shadowInsertFailure ?? null;
  process.env.SOURCE_SCHEDULE_SHADOW_ENABLED = input.shadowEnabled ? "on" : "off";
  vi.resetModules();
  const { fetchCompany } = await import("../ats-bridge");
  const { sendScanNotifications } = await import("../cron/send-scan-notifications");
  vi.mocked(fetchCompany).mockImplementation(async (row, mode) => {
    state.fetchCalls.push(`${row.id}:${mode}`);
    return {
      company: row.name,
      mode,
      jobs: [makeRawJob(`job-${row.id}-${mode}`)],
      error: null,
    };
  });
  vi.mocked(sendScanNotifications).mockResolvedValue({ emailResults: [], errors: [] });
  const { runCronJob } = await import("../runner");
  const result = await runCronJob("manual", { runId: "run-integration" });
  return {
    result,
    fetchCalls: [...state.fetchCalls],
    rpcCalls: structuredClone(state.rpcCalls),
    mutations: structuredClone(state.mutations),
    accessedTables: [...state.accessedTables],
    emailCalls: vi.mocked(sendScanNotifications).mock.calls.length,
  };
}

function actualMutations(mutations: Mutation[]) {
  return mutations.filter((entry) => entry.table !== "source_schedule_shadow_observations");
}

function shadowInserts(mutations: Mutation[]) {
  return mutations.filter((entry) => entry.table === "source_schedule_shadow_observations");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW_MS);
  vi.spyOn(console, "log").mockImplementation(() => {});
  delete process.env.SOURCE_SCHEDULE_SHADOW_ENABLED;
  delete process.env.SOURCE_FETCH_TELEMETRY_ENABLED;
});

afterEach(() => {
  delete process.env.SOURCE_SCHEDULE_SHADOW_ENABLED;
  delete process.env.SOURCE_FETCH_TELEMETRY_ENABLED;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("shadow scheduling on real cron runs", () => {
  it("records hypothetical selection without changing HTTP work, upserts, email, cursor or last_cron_at", async () => {
    const disabled = await runScenario({ shadowEnabled: false });
    const enabled = await runScenario({ shadowEnabled: true });

    expect(enabled.fetchCalls).toEqual(disabled.fetchCalls);
    expect(enabled.fetchCalls).toHaveLength(40);
    expect(enabled.fetchCalls[0]).toBe("c00:global");
    expect(enabled.fetchCalls[39]).toBe("c39:global");
    expect(enabled.result.total_fetched).toBe(disabled.result.total_fetched);
    expect(enabled.result.errors).toEqual(disabled.result.errors);
    expect(enabled.result.warnings).toEqual(disabled.result.warnings);
    expect(enabled.result.email_results).toEqual(disabled.result.email_results);
    expect(enabled.result.duration_ms).toBe(disabled.result.duration_ms);
    expect(enabled.result.source_attempt_telemetry).toEqual(
      disabled.result.source_attempt_telemetry,
    );
    expect(enabled.emailCalls).toBe(1);
    expect(enabled.emailCalls).toBe(disabled.emailCalls);
    expect(enabled.rpcCalls).toEqual(disabled.rpcCalls);

    expect(actualMutations(enabled.mutations)).toEqual(actualMutations(disabled.mutations));
    const configUpdates = enabled.mutations.filter(
      (entry) => entry.table === "app_config" && entry.operation === "update",
    );
    expect(
      configUpdates.some(
        (entry) => (entry.payload as { last_cron_at?: string }).last_cron_at === NOW,
      ),
    ).toBe(true);
    expect(disabled.mutations.filter((entry) => entry.table === "user_jobs_cache")).toEqual([]);
    expect(enabled.mutations.filter((entry) => entry.table === "user_jobs_cache")).toEqual([]);
    expect(shadowInserts(disabled.mutations)).toHaveLength(0);
    expect(enabled.accessedTables).not.toContain("user_jobs_cache");
    expect(disabled.accessedTables).not.toContain("source_schedule_shadow_observations");
    expect(disabled.accessedTables).not.toContain("source_schedule_state");

    const shadowRows = shadowInserts(enabled.mutations);
    expect(shadowRows).toHaveLength(1);
    const inserted = shadowRows[0].payload as Record<string, unknown>;
    expect(inserted.run_id).toBe("run-integration");
    expect(inserted.observed_at).toBe(NOW);
    expect(inserted.actual_selected_task_keys).toEqual(enabled.fetchCalls);
    expect(inserted.hypothetical_core_task_keys).toEqual([
      "c40:global",
      "c41:global",
      "c42:global",
      "c43:global",
      "c44:global",
    ]);
    expect(inserted.hypothetical_selected_task_keys).toHaveLength(40);
    expect(inserted.hypothetical_selected_task_keys).not.toEqual(enabled.fetchCalls);
    expect(inserted.core_deferred_count).toBe(0);
    expect(inserted.due_core_count).toBe(5);
    expect(inserted.capacity_infeasible).toBe(false);
  });

  it("isolates shadow observation insert failures from the real run", async () => {
    const normal = await runScenario({ shadowEnabled: true });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await runScenario({ shadowEnabled: true, shadowInsertFailure: "throw" });
    expect(failed.fetchCalls).toEqual(normal.fetchCalls);
    expect(failed.result.total_fetched).toBe(normal.result.total_fetched);
    expect(failed.result.errors).toEqual(normal.result.errors);
    expect(failed.result.warnings).toEqual(normal.result.warnings);
    expect(failed.result.email_results).toEqual(normal.result.email_results);
    expect(actualMutations(failed.mutations)).toEqual(actualMutations(normal.mutations));
    expect(errorSpy).toHaveBeenCalledWith(
      "[source-schedule-shadow] observation failed:",
      "shadow insert threw",
    );

    const returnedError = await runScenario({ shadowEnabled: true, shadowInsertFailure: "error" });
    expect(returnedError.fetchCalls).toEqual(normal.fetchCalls);
    expect(actualMutations(returnedError.mutations)).toEqual(actualMutations(normal.mutations));
  });
});
