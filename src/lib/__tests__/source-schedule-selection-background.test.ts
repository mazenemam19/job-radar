import { describe, expect, it } from "vitest";
import { applyShadowAttemptOutcomes } from "../source-schedule-transitions";
import { selectShadowSchedule } from "../source-schedule-selection";
import {
  HOUR_MS,
  NOW,
  NOW_MS,
  coreState,
  dueAtMinutesAgo,
  shadowAttempt,
  shadowCompany,
  shadowState,
} from "./source-schedule-fixtures";

function coreBatch(count: number) {
  const companies = Array.from({ length: count }, (_, index) =>
    shadowCompany(`core-${String(index).padStart(2, "0")}`, {
      created_at: "2025-01-01T00:00:00.000Z",
    }),
  );
  const states = companies.map((company, index) => coreState(company.id, count - index));
  return { companies, states };
}

function backgroundBatch(count: number) {
  return Array.from({ length: count }, (_, index) =>
    shadowCompany(`bg-${String(index).padStart(2, "0")}`, {
      created_at: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
    }),
  );
}

function markSelectedAsSucceeded(
  states: ReturnType<typeof coreState>[],
  selectedTaskKeys: string[],
  runId: string,
  timestamp = NOW,
) {
  const attempts = selectedTaskKeys
    .filter((key) => key.startsWith("bg-"))
    .map((key) =>
      shadowAttempt({
        runId,
        companyId: key.split(":")[0],
        selectedAt: timestamp,
        completedAt: timestamp,
        newCount: 1,
        persistedCount: 1,
      }),
    );
  return applyShadowAttemptOutcomes(states, attempts);
}

describe("shadow background exploration lane", () => {
  it("covers every active background member before repeating across bounded runs", () => {
    const core = coreBatch(32);
    const background = backgroundBatch(20);
    const companies = [...core.companies, ...background];
    let states = core.states;
    const flattened: string[] = [];

    for (let run = 1; run <= 3; run += 1) {
      const selection = selectShadowSchedule({ companies, states, now: NOW });
      expect(selection.core_selected_count).toBe(32);
      expect(selection.background_selected_count).toBe(Math.min(8, 20 - (run - 1) * 8));
      const backgroundKeys = selection.background_selected.map((task) => task.task_key);
      flattened.push(...backgroundKeys);
      states = markSelectedAsSucceeded(states, selection.selected_task_keys, `run-${run}`);
    }

    expect(flattened.slice(0, 20)).toEqual(background.map((company) => `${company.id}:global`));
    expect(new Set(flattened.slice(0, 20)).size).toBe(20);
  });

  it("shortens background cycle length when unused core slots spill to background", () => {
    const core = coreBatch(10);
    const background = backgroundBatch(20);
    const selection = selectShadowSchedule({
      companies: [...core.companies, ...background],
      states: core.states,
      now: NOW,
    });
    expect(selection.core_selected_count).toBe(10);
    expect(selection.background_selected_count).toBe(20);
    expect(selection.background_reserved_slots_used).toBe(8);
    expect(selection.background_spill_slots_used).toBe(12);
    expect(selection.selected_task_keys).toHaveLength(30);
    expect(new Set(selection.background_selected.map((task) => task.task_key)).size).toBe(20);
  });

  it("orders never-attempted FIFO first, then eligibility, cycle key and stable IDs", () => {
    const core = coreBatch(32);
    const newLate = shadowCompany("new-late", { created_at: "2026-02-01T00:00:00.000Z" });
    const newEarly = shadowCompany("new-early", { created_at: "2026-01-01T00:00:00.000Z" });
    const attempted = ["a", "b", "c", "d"].map((id) =>
      shadowCompany(id, { created_at: "2025-06-01T00:00:00.000Z" }),
    );
    const attempts = attempted.map((company) =>
      shadowAttempt({
        runId: "history",
        companyId: company.id,
        selectedAt: "2026-12-20T00:00:00.000Z",
        newCount: 1,
        persistedCount: 1,
      }),
    );
    const states = [
      ...core.states,
      shadowState("a", {
        cadenceClass: "background",
        nextEligibleAt: dueAtMinutesAgo(30),
        fairnessCycleKey: "000002",
      }),
      shadowState("b", {
        cadenceClass: "background",
        nextEligibleAt: dueAtMinutesAgo(30),
        fairnessCycleKey: "000001",
      }),
      shadowState("c", {
        cadenceClass: "background",
        nextEligibleAt: dueAtMinutesAgo(10),
        fairnessCycleKey: "000000",
      }),
      shadowState("d", {
        cadenceClass: "background",
        nextEligibleAt: new Date(NOW_MS + HOUR_MS).toISOString(),
        fairnessCycleKey: null,
      }),
    ];
    const selection = selectShadowSchedule({
      companies: [...core.companies, newLate, newEarly, ...attempted],
      states,
      attempts,
      now: NOW,
    });
    expect(selection.background_selected.map((task) => task.task_key)).toEqual([
      "new-early:global",
      "new-late:global",
      "b:global",
      "a:global",
      "c:global",
    ]);
    expect(selection.background_selected.map((task) => task.task_key)).not.toContain("d:global");
  });

  it("does not advance fairness or learning when hypothetical tasks are skipped or unstarted", () => {
    const core = coreBatch(32);
    const background = backgroundBatch(10);
    const companies = [...core.companies, ...background];
    const first = selectShadowSchedule({
      companies,
      states: core.states,
      now: NOW,
    });
    const firstBackground = first.background_selected.map((task) => task.task_key);
    const skippedAttempt = shadowAttempt({
      runId: "run-skipped",
      companyId: firstBackground[0].split(":")[0],
      selectedAt: NOW,
      state: "skipped",
      startedAt: null,
      completedAt: NOW,
      errorClass: "skipped_time_budget",
    });
    const unstartedAttempt = shadowAttempt({
      runId: "run-unstarted",
      companyId: firstBackground[1].split(":")[0],
      selectedAt: NOW,
      state: "selected",
      startedAt: null,
      completedAt: null,
    });
    const statesAfter = applyShadowAttemptOutcomes(core.states, [skippedAttempt, unstartedAttempt]);
    expect(statesAfter).toEqual(core.states);

    const second = selectShadowSchedule({
      companies,
      states: statesAfter,
      attempts: [skippedAttempt, unstartedAttempt],
      now: NOW,
    });
    expect(second.background_selected.slice(0, 2).map((task) => task.task_key)).toEqual(
      firstBackground.slice(0, 2),
    );
  });
});
