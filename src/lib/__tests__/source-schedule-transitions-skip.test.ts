import { describe, expect, it } from "vitest";
import {
  applyShadowAttemptOutcome,
  applyShadowAttemptOutcomes,
  nextFairnessCycleKey,
} from "../source-schedule-transitions";
import { NOW, dueAtMinutesAgo, shadowAttempt, shadowState } from "./source-schedule-fixtures";

const TASK_COMPANY = "source-1";

function focusState(overrides: Parameters<typeof shadowState>[1] = {}) {
  return shadowState(TASK_COMPANY, {
    cadenceClass: "focus",
    nextEligibleAt: dueAtMinutesAgo(5),
    dueClass: "due",
    ...overrides,
  });
}

function outcome(state: ReturnType<typeof focusState>, attempt: ReturnType<typeof shadowAttempt>) {
  return applyShadowAttemptOutcome({
    companyId: TASK_COMPANY,
    mode: "global",
    previousState: state,
    attempt,
  });
}

describe("shadow schedule skipped outcomes", () => {
  it("does not advance learning or fairness for skipped or unstarted outcomes", () => {
    const previous = focusState({
      transientFailureCount: 1,
      hardFailureCount: 2,
      lowRelevanceCount: 1,
      fairnessCycleKey: "000007",
    });
    const skipped = outcome(
      previous,
      shadowAttempt({
        runId: "run-skip",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "skipped",
        startedAt: null,
        errorClass: "skipped_time_budget",
      }),
    );
    expect(skipped).toMatchObject({
      outcome_class: "not-started",
      changed: false,
      skip_reason: "skipped_or_unstarted",
      demoted: false,
      backoff_ms: 0,
    });
    expect(skipped.state).toEqual(previous);
    expect(skipped.next_eligible_at).toBe(previous.nextEligibleAt);

    const unstarted = outcome(
      previous,
      shadowAttempt({
        runId: "run-unstarted",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        state: "selected",
        startedAt: null,
        completedAt: null,
      }),
    );
    expect(unstarted.changed).toBe(false);
    expect(unstarted.state).toEqual(previous);
    expect(unstarted.state.fairnessCycleKey).toBe("000007");

    const inFlight = outcome(
      previous,
      shadowAttempt({
        runId: "run-inflight",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        state: "selected",
        startedAt: NOW,
        completedAt: null,
      }),
    );
    expect(inFlight.changed).toBe(false);
    expect(inFlight.state.fairnessCycleKey).toBe("000007");
  });
});

describe("shadow schedule batch outcomes", () => {
  it("applies a batch chronologically, ignores skipped new sources and advances fairness keys", () => {
    const previous = focusState({ fairnessCycleKey: null });
    const skippedNew = shadowAttempt({
      runId: "run-1",
      companyId: "new-source",
      selectedAt: "2026-12-30T10:00:00.000Z",
      state: "skipped",
      startedAt: null,
      completedAt: "2026-12-30T10:00:00.000Z",
    });
    const secondRun = shadowAttempt({
      runId: "run-2",
      companyId: TASK_COMPANY,
      selectedAt: "2026-12-30T11:00:00.000Z",
      completedAt: "2026-12-30T11:00:00.000Z",
      state: "empty",
      newCount: 0,
      validEmptyCount: 1,
    });
    const states = applyShadowAttemptOutcomes([previous], [secondRun, skippedNew]);
    expect(states.map((state) => state.companyId)).toEqual([TASK_COMPANY]);
    expect(states[0].lowRelevanceCount).toBe(1);
    expect(states[0].fairnessCycleKey).toBe("000001");
    expect(nextFairnessCycleKey("000001")).toBe("000002");
    expect(nextFairnessCycleKey(null)).toBe("000001");
  });
});
