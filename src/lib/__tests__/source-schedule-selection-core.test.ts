import { describe, expect, it } from "vitest";
import {
  SHADOW_SCHEDULE_POLICY_FIXTURE,
  SHADOW_SCHEDULE_SELECTION_DEFINITION,
} from "../source-schedule-policy-types";
import { selectShadowSchedule } from "../source-schedule-selection";
import {
  HOUR_MS,
  NOW,
  NOW_MS,
  coreState,
  shadowCompany,
  shadowState,
} from "./source-schedule-fixtures";

function coreCompanies(count: number) {
  return Array.from({ length: count }, (_, index) =>
    shadowCompany(`c${String(index).padStart(2, "0")}`, {
      created_at: `2025-01-${String((index % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
    }),
  );
}

function backgroundCompanies(count: number) {
  return Array.from({ length: count }, (_, index) =>
    shadowCompany(`b${String(index).padStart(2, "0")}`, {
      created_at: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
    }),
  );
}

describe("shadow schedule policy fixtures and core selection", () => {
  it("uses only the shadow fixture capacity and cadence values", () => {
    expect(SHADOW_SCHEDULE_POLICY_FIXTURE).toMatchObject({
      version: "shadow-hybrid-v1",
      totalSlotsPerRun: 40,
      coreSlotsPerRun: 32,
      backgroundSlotsPerRun: 8,
      coreSlotsPerDay: 64,
      runsPerDay: 2,
      focusIntervalMs: 12 * HOUR_MS,
      watchIntervalMs: 24 * HOUR_MS,
    });
    expect(SHADOW_SCHEDULE_SELECTION_DEFINITION).toContain("Shadow-only hybrid policy fixture");
    expect(SHADOW_SCHEDULE_SELECTION_DEFINITION).toContain("never response totals");
  });

  it("retains eight background slots with 41 due core sources and exposes deferral", () => {
    const core = coreCompanies(41);
    const background = backgroundCompanies(8);
    const states = core.map((company, index) => coreState(company.id, 41 - index));
    const selection = selectShadowSchedule({
      companies: [...core, ...background],
      states,
      now: NOW,
    });

    expect(selection.shadow_only).toBe(true);
    expect(selection.read_only).toBe(true);
    expect(selection.total_active_tasks).toBe(49);
    expect(selection.due_core_count).toBe(41);
    expect(selection.due_background_count).toBe(8);
    expect(selection.core_selected_count).toBe(32);
    expect(selection.background_selected_count).toBe(8);
    expect(selection.selected_task_keys).toHaveLength(40);
    expect(selection.core_slots_per_run).toBe(32);
    expect(selection.background_slots_per_run).toBe(8);
    expect(selection.core_deferred_count).toBe(9);
    expect(selection.capacity_infeasible).toBe(false);
    expect(selection.core_selected.map((task) => task.task_key)).toEqual(
      core.slice(0, 32).map((company) => `${company.id}:global`),
    );
    expect(selection.deferred_core.map((task) => task.task_key)).toEqual(
      core.slice(32).map((company) => `${company.id}:global`),
    );
    expect(selection.background_selected.map((task) => task.task_key)).toEqual(
      background.map((company) => `${company.id}:global`),
    );
    expect(selection.background_selected.every((task) => task.slot === "background_reserved")).toBe(
      true,
    );
    expect(selection.max_due_lateness_ms).toBe(9 * 60_000);
    expect(selection.core_selected[0].lateness_ms).toBe(41 * 60_000);
  });

  it("marks explicit pins and demand above nominal daily capacity as capacity_infeasible", () => {
    const pinned = coreCompanies(33);
    const background = backgroundCompanies(8);
    const pinnedSelection = selectShadowSchedule({
      companies: [...pinned, ...background],
      states: pinned.map((company) =>
        shadowState(company.id, {
          priorityClass: "pinned",
          cadenceClass: "focus",
          nextEligibleAt: new Date(NOW_MS + HOUR_MS).toISOString(),
          dueClass: "not_due",
        }),
      ),
      now: NOW,
    });
    expect(pinnedSelection.due_core_count).toBe(33);
    expect(pinnedSelection.pinned_core_due_count).toBe(33);
    expect(pinnedSelection.core_selected_count).toBe(32);
    expect(pinnedSelection.background_selected_count).toBe(8);
    expect(pinnedSelection.selected_task_keys).toHaveLength(40);
    expect(pinnedSelection.core_deferred_count).toBe(1);
    expect(pinnedSelection.capacity_infeasible).toBe(true);
    expect(pinnedSelection.capacity_infeasible_reasons[0]).toContain("Explicit pins (33)");
    expect(pinnedSelection.core_slots_per_run).toBe(32);
    expect(pinnedSelection.background_slots_per_run).toBe(8);
    expect(pinnedSelection.core_selected.every((task) => task.reason === "core_pinned")).toBe(true);

    const overloaded = coreCompanies(65);
    const overloadSelection = selectShadowSchedule({
      companies: overloaded,
      states: overloaded.map((company, index) => coreState(company.id, 65 - index)),
      now: NOW,
    });
    expect(overloadSelection.core_selected_count).toBe(32);
    expect(overloadSelection.core_deferred_count).toBe(33);
    expect(overloadSelection.capacity_infeasible).toBe(true);
    expect(overloadSelection.capacity_infeasible_reasons.join(" ")).toContain(
      "exceeds nominal daily core capacity (64)",
    );
    expect(overloadSelection.selected_task_keys).toHaveLength(32);
  });
});
