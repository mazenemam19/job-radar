import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  generateSourceBaselineReport,
  loadSourceBaselineReportInput,
} from "../source-baseline-report-loader";
import type { createAdminClient } from "../supabase/admin";

type AdminDb = ReturnType<typeof createAdminClient>;

const WINDOW_START = "2026-12-01T00:00:00.000Z";
const WINDOW_END = "2026-12-15T00:00:00.000Z";

interface RecordedCall {
  table: string;
  method: string;
  args: unknown[];
}

function attemptRow() {
  return {
    run_id: "run-1",
    trigger: "manual",
    company_id: "c1",
    company_name: "Company c1",
    ats_type: "greenhouse",
    slug: "slug-c1",
    mode: "local",
    state: "succeeded",
    selected_at: "2026-12-02T10:00:00.000Z",
    started_at: "2026-12-02T10:00:00.000Z",
    completed_at: "2026-12-02T10:00:00.100Z",
    duration_ms: 100,
    error_class: null,
    error_message: null,
    cooldown_blocked: false,
    budget_exceeded: false,
    provider_raw_count: 2,
    normalized_count: 2,
    valid_empty_count: 0,
    request_attempts: 2,
    initial_request_count: 2,
    retry_count: 0,
    retry_after_429_count: 0,
    list_request_count: 2,
    page_request_count: 0,
    detail_request_count: 0,
    cache_hit_detail_count: 0,
    request_duration_ms: 50,
    status_class_counts: { "2xx": 2 },
    persisted_count: 2,
    upsert_failure_count: 0,
    lineage_enabled: true,
    new_count: 2,
    changed_count: 0,
    unchanged_count: 0,
    new_de_count: 1,
    new_student_count: 1,
    new_de_student_count: 1,
    partial_persist: false,
    new_job_ids: ["job-1", "job-legacy"],
    unpersisted_job_ids: [],
    created_at: "2026-12-02T10:00:00.100Z",
  };
}

function postingRows() {
  return [
    {
      id: "job-1",
      posted_at: "2026-12-01T10:00:00.000Z",
      first_seen_at: "2026-12-02T10:00:00.000Z",
      first_seen_basis: "observed",
      date_unknown: false,
      country_code: "DE",
      employment_types: ["working_student"],
      title: "Working Student Frontend",
      description: "React",
    },
    {
      id: "job-legacy",
      posted_at: "2026-10-01T10:00:00.000Z",
      first_seen_at: null,
      first_seen_basis: "legacy_baseline",
      date_unknown: false,
      country_code: "DE",
      employment_types: ["working_student"],
      title: "Legacy Working Student",
      description: "React",
    },
  ];
}

function catalogRow() {
  return {
    id: "c1",
    name: "Company c1",
    ats: "greenhouse",
    slug: "slug-c1",
    created_at: "2026-11-01T00:00:00.000Z",
    pipeline_local: true,
    pipeline_global: false,
    is_active: true,
  };
}

function createMockDb(errorTable: string | null = null) {
  const calls: RecordedCall[] = [];
  const from = vi.fn((table: string) => {
    const result = () => {
      if (table === errorTable) return { data: null, error: { message: "boom" } };
      if (table === "source_fetch_attempts") return { data: [attemptRow()], error: null };
      if (table === "raw_jobs") return { data: postingRows(), error: null };
      if (table === "ats_companies") return { data: [catalogRow()], error: null };
      throw new Error(`unexpected table ${table}`);
    };
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "gte", "lte", "order", "range", "in"]) {
      chain[method] = vi.fn((...args: unknown[]) => {
        calls.push({ table, method, args });
        return chain;
      });
    }
    chain.then = (
      onfulfilled?: ((value: { data: unknown; error: unknown }) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) => Promise.resolve(result()).then(onfulfilled ?? undefined, onrejected ?? undefined);
    return chain;
  });
  const rpc = vi.fn();
  return { db: { from, rpc } as unknown as AdminDb, from, rpc, calls };
}

function callsFor(calls: RecordedCall[], table: string, method: string): RecordedCall[] {
  return calls.filter((call) => call.table === table && call.method === method);
}

describe("frozen baseline report loader", () => {
  it("loads only read-only selects for the frozen window and builds the frozen report", async () => {
    const mock = createMockDb();
    const report = await generateSourceBaselineReport(mock.db, {
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      generatedAt: WINDOW_END,
    });

    expect(report.window.start).toBe(WINDOW_START);
    expect(report.window.end).toBe(WINDOW_END);
    expect(report.queries.windowStart).toBe(WINDOW_START);
    expect(report.totals.attempts).toBe(1);
    expect(report.totals.recordedNewCount).toBe(2);
    expect(report.totals.confirmedNewCount).toBe(1);
    expect(report.totals.confirmedNewDeCount).toBe(1);
    expect(report.totals.confirmedNewStudentCount).toBe(1);
    expect(report.totals.confirmedNewDeStudentCount).toBe(1);
    expect(report.totals.legacyExcludedNewJobIdCount).toBe(1);
    expect(report.firstSeenLatency.sampleCount).toBe(1);
    expect(report.firstSeenLatency.medianMs).toBe(24 * 3_600_000);
    expect(report.rotationCoverage.completeRotationCount).toBe(1);
    expect(report.evidenceGate.met).toBe(false);

    expect(mock.from).toHaveBeenCalledWith("source_fetch_attempts");
    expect(mock.from).toHaveBeenCalledWith("raw_jobs");
    expect(mock.from).toHaveBeenCalledWith("ats_companies");
    expect(callsFor(mock.calls, "source_fetch_attempts", "gte")[0].args).toEqual([
      "selected_at",
      WINDOW_START,
    ]);
    expect(callsFor(mock.calls, "source_fetch_attempts", "lte")[0].args).toEqual([
      "selected_at",
      WINDOW_END,
    ]);
    expect(callsFor(mock.calls, "source_fetch_attempts", "order").map((call) => call.args)).toEqual(
      [
        ["selected_at", { ascending: true }],
        ["run_id", { ascending: true }],
        ["company_id", { ascending: true }],
        ["mode", { ascending: true }],
      ],
    );
    expect(callsFor(mock.calls, "source_fetch_attempts", "range")[0].args).toEqual([0, 999]);
    expect(callsFor(mock.calls, "raw_jobs", "in")[0].args).toEqual([
      "id",
      ["job-1", "job-legacy"],
    ]);
    expect(callsFor(mock.calls, "ats_companies", "order")[0].args).toEqual([
      "created_at",
      { ascending: true },
    ]);
    expect(
      mock.calls.every((call) =>
        ["select", "gte", "lte", "order", "range", "in"].includes(call.method),
      ),
    ).toBe(true);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("throws when a read-only query fails", async () => {
    const mock = createMockDb("source_fetch_attempts");
    await expect(
      loadSourceBaselineReportInput(mock.db, {
        windowStart: WINDOW_START,
        windowEnd: WINDOW_END,
      }),
    ).rejects.toThrow("Failed to load source_fetch_attempts: boom");
  });

  it("keeps loader and script source free of database write calls", () => {
    for (const relativePath of [
      "src/lib/source-baseline-report-loader.ts",
      "src/lib/source-baseline-report-cli.ts",
      "src/scripts/source-baseline-report.ts",
    ]) {
      const source = readFileSync(path.join(process.cwd(), relativePath), "utf8");
      expect(source, relativePath).not.toMatch(/\.(insert|update|delete|upsert|rpc)\(/);
    }
  });
});
