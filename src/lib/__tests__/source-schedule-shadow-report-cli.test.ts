import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSourceScheduleShadowDryRunPlan,
  parseSourceScheduleShadowReportArgs,
  runSourceScheduleShadowReportCli,
} from "../source-schedule-shadow-report-cli";
import {
  loadSourceScheduleShadowReportInput,
  generateSourceScheduleShadowReport,
} from "../source-schedule-shadow-report-loader";
import type { SourceScheduleShadowReport } from "../source-schedule-shadow-report-types";
import { DAY_MS } from "./source-schedule-fixtures";

const WINDOW_START = "2026-12-01T00:00:00.000Z";
const WINDOW_END = "2026-12-08T00:00:00.000Z";

const writes: string[] = [];
const accessedTables: string[] = [];
const observationRows = [
  {
    run_id: "r1",
    observed_at: "2026-12-01T12:00:00.000Z",
    policy_version: "shadow-hybrid-v1",
    actual_selected_task_keys: ["c1:global"],
    hypothetical_selected_task_keys: ["c1:global", "c2:global"],
    hypothetical_core_task_keys: ["c1:global"],
    hypothetical_background_task_keys: ["c2:global"],
    core_deferred_count: 1,
    max_due_lateness_ms: 60_000,
    capacity_infeasible: false,
    due_core_count: 2,
    due_background_count: 1,
  },
  {
    run_id: "r2",
    observed_at: "2026-12-02T12:00:00.000Z",
    policy_version: "shadow-hybrid-v1",
    actual_selected_task_keys: ["c2:global"],
    hypothetical_selected_task_keys: ["c2:global"],
    hypothetical_core_task_keys: [],
    hypothetical_background_task_keys: ["c2:global"],
    core_deferred_count: 0,
    max_due_lateness_ms: 0,
    capacity_infeasible: false,
    due_core_count: 0,
    due_background_count: 1,
  },
  {
    run_id: "r3",
    observed_at: "2026-12-03T12:00:00.000Z",
    policy_version: "shadow-hybrid-v1",
    actual_selected_task_keys: ["c3:global"],
    hypothetical_selected_task_keys: ["c3:global"],
    hypothetical_core_task_keys: ["c3:global"],
    hypothetical_background_task_keys: [],
    core_deferred_count: 0,
    max_due_lateness_ms: 0,
    capacity_infeasible: true,
    due_core_count: 33,
    due_background_count: 0,
  },
  {
    run_id: "r4",
    observed_at: "2026-12-04T12:00:00.000Z",
    policy_version: "shadow-hybrid-v1",
    actual_selected_task_keys: ["c4:global"],
    hypothetical_selected_task_keys: ["c4:global"],
    hypothetical_core_task_keys: ["c4:global"],
    hypothetical_background_task_keys: [],
    core_deferred_count: 0,
    max_due_lateness_ms: 0,
    capacity_infeasible: false,
    due_core_count: 1,
    due_background_count: 0,
  },
];

function catalogRow(id: string, createdAt: string) {
  return {
    ats: "greenhouse",
    city: "Berlin",
    country: "DE",
    country_flag: "DE",
    created_at: createdAt,
    id,
    is_active: true,
    is_featured: false,
    name: `Company ${id}`,
    pipeline_global: true,
    pipeline_local: false,
    pipeline_visa: false,
    slug: `slug-${id}`,
    updated_at: createdAt,
  };
}

const catalogRows = [
  catalogRow("c1", "2025-01-01T00:00:00.000Z"),
  catalogRow("c2", "2025-01-02T00:00:00.000Z"),
  catalogRow("c3", "2025-01-03T00:00:00.000Z"),
  catalogRow("c4", "2025-01-04T00:00:00.000Z"),
];

function makeChain(table: string) {
  const data =
    table === "source_schedule_shadow_observations"
      ? observationRows
      : table === "ats_companies"
        ? catalogRows
        : null;
  const resolve = () => Promise.resolve({ data, error: null });
  const self: Record<string, unknown> = {};
  for (const method of [
    "select",
    "eq",
    "neq",
    "in",
    "order",
    "range",
    "limit",
    "gte",
    "lte",
    "single",
  ]) {
    self[method] = vi.fn().mockReturnValue(self);
  }
  self.insert = vi.fn((payload: unknown) => {
    writes.push(`${table}:insert:${JSON.stringify(payload)}`);
    return resolve();
  });
  self.update = vi.fn((payload: unknown) => {
    writes.push(`${table}:update:${JSON.stringify(payload)}`);
    return self;
  });
  self.upsert = vi.fn((payload: unknown) => {
    writes.push(`${table}:upsert:${JSON.stringify(payload)}`);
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
    accessedTables.push(table);
    return makeChain(table);
  }),
};

beforeEach(() => {
  vi.clearAllMocks();
  writes.length = 0;
  accessedTables.length = 0;
});

describe("shadow schedule report loader and CLI", () => {
  it("loads only observations and catalog snapshot and generates the read-only report", async () => {
    const result = await generateSourceScheduleShadowReport(mockDb as never, {
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      generatedAt: WINDOW_END,
    });
    expect(accessedTables).toEqual(["source_schedule_shadow_observations", "ats_companies"]);
    expect(writes).toEqual([]);
    expect(result.read_only).toBe(true);
    expect(result.shadow_only).toBe(true);
    expect(result.production_scheduling_enabled).toBe(false);
    expect(result.aggregate).toMatchObject({
      observation_count: 4,
      actual_selected_total: 4,
      hypothetical_selected_total: 5,
      overlap_total: 4,
      hypothetical_only_total: 1,
      max_core_deferred_count: 1,
      max_due_lateness_ms: 60_000,
      capacity_infeasible_run_count: 1,
    });
    expect(result.evidence_gate.met).toBe(true);
    expect(result.evidence_gate.production_activation_authorized).toBe(false);

    const input = await loadSourceScheduleShadowReportInput(mockDb as never, {
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
    });
    expect(input.observations).toHaveLength(4);
    expect(input.catalog).toHaveLength(4);
    expect(writes).toEqual([]);
  });

  it("parses CLI args and prints a read-only dry-run plan without database work", async () => {
    const args = parseSourceScheduleShadowReportArgs([
      "--window-start",
      "2026-12-01T00:00:00+00:00",
      "--window-end",
      WINDOW_END,
      "--output",
      "shadow-report.json",
      "--dry-run",
    ]);
    expect(args).toEqual({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      outputPath: "shadow-report.json",
      dryRun: true,
    });
    const plan = buildSourceScheduleShadowDryRunPlan(args);
    expect(plan).toMatchObject({
      read_only: true,
      shadow_only: true,
      production_scheduling_enabled: false,
      dry_run: true,
      window: {
        start: WINDOW_START,
        end: WINDOW_END,
        duration_ms: 7 * DAY_MS,
        duration_days: 7,
        utc_normalized: true,
      },
    });
    expect(plan.criteria.join(" ")).toContain("7 days");

    const stdout: string[] = [];
    const writeFile = vi.fn();
    const generateReport = vi.fn();
    const result = await runSourceScheduleShadowReportCli(
      ["--window-start", args.windowStart, "--window-end", args.windowEnd, "--dry-run"],
      {
        generateReport,
        writeFile,
        writeStdout: (text) => stdout.push(text),
      },
    );
    expect(result).toEqual({ report: null, wroteOutputPath: null, dryRun: true });
    expect(generateReport).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(JSON.parse(stdout[0])).toMatchObject({ dry_run: true, read_only: true });
  });

  it("writes the report to stdout and optional output path", async () => {
    const fakeReport = {
      read_only: true,
      evidence_gate: { production_activation_authorized: false },
    } as unknown as SourceScheduleShadowReport;
    const stdout: string[] = [];
    const writeFile = vi.fn();
    const generateReport = vi.fn().mockResolvedValue(fakeReport);
    const result = await runSourceScheduleShadowReportCli(
      ["--window-start", WINDOW_START, "--window-end", WINDOW_END, "--output", "evidence.json"],
      { generateReport, writeFile, writeStdout: (text) => stdout.push(text) },
    );
    expect(result).toEqual({
      report: fakeReport,
      wroteOutputPath: "evidence.json",
      dryRun: false,
    });
    expect(generateReport).toHaveBeenCalledWith({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
    });
    expect(stdout).toHaveLength(1);
    expect(writeFile).toHaveBeenCalledWith(
      "evidence.json",
      `${JSON.stringify(fakeReport, null, 2)}\n`,
    );
  });

  it("rejects unknown, missing and invalid CLI arguments", () => {
    expect(() => parseSourceScheduleShadowReportArgs(["--bogus", "x"])).toThrow(/Unknown argument/);
    expect(() => parseSourceScheduleShadowReportArgs(["--window-start", WINDOW_START])).toThrow(
      /Usage:/,
    );
    expect(() =>
      parseSourceScheduleShadowReportArgs([
        "--window-start",
        "2026-12-01T00:00:00",
        "--window-end",
        WINDOW_END,
      ]),
    ).toThrow(/explicit UTC/);
  });
});
