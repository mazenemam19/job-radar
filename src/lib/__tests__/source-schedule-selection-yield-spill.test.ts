import { describe, expect, it } from "vitest";
import { selectShadowSchedule } from "../source-schedule-selection";
import {
  NOW,
  coreState,
  dueAtMinutesAgo,
  shadowAttempt,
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

describe("shadow schedule yield ranking", () => {
  it("honors due/lateness order and ranks by persisted new yield, not response totals or headquarters", () => {
    const first = shadowCompany("alpha", {
      name: "Alpha Headquarters",
      country: "US",
      created_at: "2025-01-01T00:00:00.000Z",
    });
    const second = shadowCompany("zeta", {
      name: "Zeta Headquarters",
      country: "DE",
      created_at: "2025-01-02T00:00:00.000Z",
    });
    const attempts = [
      shadowAttempt({
        runId: "r1",
        companyId: "alpha",
        selectedAt: "2026-12-29T00:00:00.000Z",
        providerRawCount: 10_000,
        normalizedCount: 9_999,
        persistedCount: 0,
        newCount: 0,
        requestAttempts: 1,
      }),
      shadowAttempt({
        runId: "r1",
        companyId: "zeta",
        selectedAt: "2026-12-29T00:00:00.000Z",
        providerRawCount: 1,
        normalizedCount: 1,
        persistedCount: 2,
        newCount: 2,
        requestAttempts: 4,
        initialRequestCount: 4,
        listRequestCount: 4,
      }),
    ];
    const stateDue = dueAtMinutesAgo(30);
    const states = [
      shadowState("alpha", { nextEligibleAt: stateDue, dueClass: "due", cadenceClass: "focus" }),
      shadowState("zeta", { nextEligibleAt: stateDue, dueClass: "due", cadenceClass: "focus" }),
    ];
    const selection = selectShadowSchedule({
      companies: [first, second],
      states,
      attempts,
      now: NOW,
    });
    expect(selection.core_selected.map((task) => task.task_key)).toEqual([
      "zeta:global",
      "alpha:global",
    ]);
    const alpha = selection.classifications.find((row) => row.task_key === "alpha:global");
    const zeta = selection.classifications.find((row) => row.task_key === "zeta:global");
    expect(alpha?.yield).toMatchObject({
      persisted_new_count: 0,
      persisted_new_per_attempt: 0,
      persisted_new_per_request: 0,
    });
    expect(zeta?.yield).toMatchObject({
      persisted_new_count: 2,
      request_count: 4,
      persisted_new_per_attempt: 2,
      persisted_new_per_request: 0.5,
    });
    expect(zeta?.yield.excluded_fields).toContain("provider_raw_count");
    expect(zeta?.yield.excluded_fields).toContain("employer_headquarters");

    const reversed = selectShadowSchedule({
      companies: [second, first],
      states: [...states].reverse(),
      attempts: [...attempts].reverse(),
      now: NOW,
    });
    expect(reversed.selected_task_keys).toEqual(selection.selected_task_keys);
  });
});

describe("shadow schedule core slot spillover", () => {
  it("spills unused core slots to background without exceeding 40", () => {
    const core = coreCompanies(5);
    const background = backgroundCompanies(35);
    const selection = selectShadowSchedule({
      companies: [...core, ...background],
      states: core.map((company, index) => coreState(company.id, 5 - index)),
      now: NOW,
    });
    expect(selection.core_selected_count).toBe(5);
    expect(selection.background_selected_count).toBe(35);
    expect(selection.background_reserved_slots_used).toBe(8);
    expect(selection.background_spill_slots_used).toBe(27);
    expect(selection.unused_total_slots).toBe(0);
    expect(selection.selected_task_keys).toHaveLength(40);
    expect(
      selection.background_selected.slice(8).every((task) => task.slot === "background_spill"),
    ).toBe(true);

    const limited = selectShadowSchedule({
      companies: [...core, ...background.slice(0, 3)],
      states: core.map((company, index) => coreState(company.id, 5 - index)),
      now: NOW,
    });
    expect(limited.core_selected_count).toBe(5);
    expect(limited.background_selected_count).toBe(3);
    expect(limited.background_reserved_slots_used).toBe(3);
    expect(limited.background_spill_slots_used).toBe(0);
    expect(limited.unused_total_slots).toBe(32);
  });
});
