import { describe, expect, it } from "vitest";
import { buildSourceScheduleShadowReport } from "../source-schedule-shadow-report";
import {
  SOURCE_SCHEDULE_SHADOW_EVIDENCE_NOTE,
  SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION,
  SOURCE_SCHEDULE_SHADOW_REPORT_VERSION,
  type SourceScheduleShadowObservationRecord,
} from "../source-schedule-shadow-report-types";
import { DAY_MS, shadowCompany } from "./source-schedule-fixtures";

const WINDOW_START = "2026-12-01T00:00:00.000Z";
const WINDOW_END = "2026-12-08T00:00:00.000Z";
const WINDOW_START_MS = Date.parse(WINDOW_START);

function atDay(dayOffset: number, hour = 12): string {
  return new Date(WINDOW_START_MS + dayOffset * DAY_MS + hour * 3_600_000).toISOString();
}

function observation(
  overrides: Partial<SourceScheduleShadowObservationRecord> & {
    run_id: string;
    observed_at: string;
    actual_selected_task_keys: string[];
  },
): SourceScheduleShadowObservationRecord {
  const hypothetical =
    overrides.hypothetical_selected_task_keys ?? overrides.actual_selected_task_keys.slice();
  const core = overrides.hypothetical_core_task_keys ?? hypothetical.slice(0, 32);
  const background = overrides.hypothetical_background_task_keys ?? hypothetical.slice(32);
  return {
    policy_version: "shadow-hybrid-v1",
    hypothetical_selected_task_keys: hypothetical,
    hypothetical_core_task_keys: core,
    hypothetical_background_task_keys: background,
    core_deferred_count: 0,
    max_due_lateness_ms: 0,
    capacity_infeasible: false,
    due_core_count: core.length,
    due_background_count: background.length,
    ...overrides,
  };
}

function fixtureCatalog() {
  return [
    shadowCompany("c1", { created_at: "2025-01-01T00:00:00.000Z" }),
    shadowCompany("c2", { created_at: "2025-01-02T00:00:00.000Z" }),
    shadowCompany("c3", { created_at: "2025-01-03T00:00:00.000Z" }),
    shadowCompany("c4", { created_at: "2025-01-04T00:00:00.000Z" }),
  ];
}

function fixtureObservations() {
  return [
    observation({
      run_id: "r-before",
      observed_at: new Date(WINDOW_START_MS - DAY_MS).toISOString(),
      actual_selected_task_keys: ["c1:global"],
    }),
    observation({
      run_id: "r1",
      observed_at: atDay(0, 12),
      actual_selected_task_keys: ["c1:global"],
      hypothetical_selected_task_keys: ["c1:global", "c2:global"],
      core_deferred_count: 9,
      max_due_lateness_ms: 120_000,
    }),
    observation({
      run_id: "r2",
      observed_at: atDay(2, 12),
      actual_selected_task_keys: ["c2:global"],
      hypothetical_selected_task_keys: ["c2:global", "c3:global"],
      capacity_infeasible: true,
      due_core_count: 33,
    }),
    observation({
      run_id: "r3",
      observed_at: atDay(4, 12),
      actual_selected_task_keys: ["c3:global"],
      hypothetical_selected_task_keys: ["c3:global"],
    }),
    observation({
      run_id: "r4",
      observed_at: atDay(6, 12),
      actual_selected_task_keys: ["c4:global"],
      hypothetical_selected_task_keys: ["c4:global", "c1:global"],
    }),
    observation({
      run_id: "r-after",
      observed_at: new Date(Date.parse(WINDOW_END) + DAY_MS).toISOString(),
      actual_selected_task_keys: ["c1:global"],
    }),
  ];
}

describe("shadow scheduler evidence report comparison", () => {
  it("compares actual and hypothetical selections over a frozen 7-day window with one rotation", () => {
    const report = buildSourceScheduleShadowReport({
      window_start: WINDOW_START,
      window_end: WINDOW_END,
      generated_at: WINDOW_END,
      observations: fixtureObservations(),
      catalog: fixtureCatalog(),
    });
    expect(report).toMatchObject({
      report_version: SOURCE_SCHEDULE_SHADOW_REPORT_VERSION,
      output_version: SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION,
      generated_at: WINDOW_END,
      read_only: true,
      shadow_only: true,
      production_scheduling_enabled: false,
    });
    expect(report.window).toEqual({
      start: WINDOW_START,
      end: WINDOW_END,
      duration_ms: 7 * DAY_MS,
      duration_days: 7,
      utc_normalized: true,
    });
    expect(report.policy).toMatchObject({
      version: "shadow-hybrid-v1",
      totalSlotsPerRun: 40,
      coreSlotsPerRun: 32,
      backgroundSlotsPerRun: 8,
      coreSlotsPerDay: 64,
    });
    expect(report.observations.map((row) => row.run_id)).toEqual(["r1", "r2", "r3", "r4"]);
    expect(report.observations[0]).toMatchObject({
      actual_selected_count: 1,
      hypothetical_selected_count: 2,
      overlap_count: 1,
      hypothetical_only_task_keys: ["c2:global"],
      core_deferred_count: 9,
      max_due_lateness_ms: 120_000,
      capacity_infeasible: false,
    });
    expect(report.observations[1]).toMatchObject({
      hypothetical_core_count: 2,
      hypothetical_background_count: 0,
      capacity_infeasible: true,
      due_core_count: 33,
    });
    expect(report.aggregate).toEqual({
      observation_count: 4,
      actual_selected_total: 4,
      hypothetical_selected_total: 7,
      overlap_total: 4,
      actual_only_total: 0,
      hypothetical_only_total: 3,
      max_core_deferred_count: 9,
      max_due_lateness_ms: 120_000,
      capacity_infeasible_run_count: 1,
      due_core_total: 38,
      due_background_total: 0,
    });
    expect(report.rotation_coverage).toMatchObject({
      available: true,
      reason: null,
      canonical_task_count: 4,
      observation_count: 4,
      complete_rotation_count: 1,
      covered_task_keys: [],
      uncovered_task_keys: [],
    });
    expect(report.evidence_gate).toMatchObject({
      required_window_days: 7,
      required_complete_rotations: 1,
      window_days: 7,
      window_satisfied: true,
      observation_count: 4,
      observations_satisfied: true,
      complete_rotation_count: 1,
      rotation_satisfied: true,
      comparison_available: true,
      met: true,
      reasons: [],
      production_activation_authorized: false,
      evaluation_status: "on_hold",
      note: SOURCE_SCHEDULE_SHADOW_EVIDENCE_NOTE,
    });
    expect(report.evidence_gate.criteria.join("\n")).toContain("issue #189");
    expect(report.definitions.shadow_selection).toContain("Shadow-only hybrid policy fixture");
    expect(report.definitions.actual_preservation).toContain("cursor-selected");
  });
});

describe("shadow scheduler evidence gate conditions", () => {
  it("keeps the evidence gate open for short windows, missing catalog and incomplete rotation", () => {
    const shortEnd = new Date(WINDOW_START_MS + 3 * DAY_MS).toISOString();
    const shortReport = buildSourceScheduleShadowReport({
      window_start: WINDOW_START,
      window_end: shortEnd,
      observations: fixtureObservations(),
      catalog: fixtureCatalog(),
    });
    expect(shortReport.evidence_gate.window_satisfied).toBe(false);
    expect(shortReport.evidence_gate.met).toBe(false);
    expect(shortReport.evidence_gate.reasons.join(" ")).toContain("3.00 days");
    expect(shortReport.evidence_gate.production_activation_authorized).toBe(false);

    const noCatalog = buildSourceScheduleShadowReport({
      window_start: WINDOW_START,
      window_end: WINDOW_END,
      observations: fixtureObservations(),
    });
    expect(noCatalog.rotation_coverage.available).toBe(false);
    expect(noCatalog.evidence_gate.rotation_satisfied).toBe(false);
    expect(noCatalog.evidence_gate.met).toBe(false);
    expect(noCatalog.evidence_gate.reasons.join(" ")).toContain("Catalog snapshot not provided");

    const incomplete = buildSourceScheduleShadowReport({
      window_start: WINDOW_START,
      window_end: WINDOW_END,
      observations: [
        observation({
          run_id: "partial",
          observed_at: atDay(0),
          actual_selected_task_keys: ["c1:global", "c2:global"],
        }),
      ],
      catalog: fixtureCatalog(),
    });
    expect(incomplete.rotation_coverage.complete_rotation_count).toBe(0);
    expect(incomplete.rotation_coverage.uncovered_task_keys).toEqual(["c3:global", "c4:global"]);
    expect(incomplete.evidence_gate.met).toBe(false);
    expect(incomplete.evidence_gate.reasons.join(" ")).toContain("Complete rotations 0");

    const empty = buildSourceScheduleShadowReport({
      window_start: WINDOW_START,
      window_end: WINDOW_END,
      observations: [],
      catalog: fixtureCatalog(),
    });
    expect(empty.evidence_gate.observations_satisfied).toBe(false);
    expect(empty.evidence_gate.met).toBe(false);
    expect(empty.evidence_gate.reasons.join(" ")).toContain(
      "No shadow observation rows fall inside the frozen window",
    );
  });

  it("rejects invalid or offset-less windows and generated timestamps", () => {
    expect(() =>
      buildSourceScheduleShadowReport({
        window_start: "2026-12-01T00:00:00",
        window_end: WINDOW_END,
        observations: [],
      }),
    ).toThrow(/explicit UTC/);
    expect(() =>
      buildSourceScheduleShadowReport({
        window_start: WINDOW_END,
        window_end: WINDOW_START,
        observations: [],
      }),
    ).toThrow(/before windowEnd/);
    expect(() =>
      buildSourceScheduleShadowReport({
        window_start: WINDOW_START,
        window_end: WINDOW_END,
        generated_at: "invalid",
        observations: [],
      }),
    ).toThrow(/generated_at/);
  });
});
