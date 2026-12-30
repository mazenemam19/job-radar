import { describe, expect, it } from "vitest";
import { classifyShadowScheduleTask } from "../source-schedule-classification";
import { applyShadowAttemptOutcome } from "../source-schedule-transitions";
import {
  HOUR_MS,
  NOW,
  NOW_MS,
  dueAtMinutesAgo,
  shadowAttempt,
  shadowCompany,
  shadowState,
} from "./source-schedule-fixtures";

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

describe("shadow schedule valid samples", () => {
  it("treats one valid empty response as a completed sample with no hold or demotion", () => {
    const emptyAttempt = shadowAttempt({
      runId: "run-empty",
      companyId: TASK_COMPANY,
      selectedAt: NOW,
      completedAt: NOW,
      state: "empty",
      newCount: 0,
      validEmptyCount: 1,
    });
    const result = outcome(focusState(), emptyAttempt);
    expect(result.outcome_class).toBe("valid-empty");
    expect(result.changed).toBe(true);
    expect(result.demoted).toBe(false);
    expect(result.review_entered).toBe(false);
    expect(result.backoff_ms).toBe(0);
    expect(result.state).toMatchObject({
      lowRelevanceCount: 1,
      transientFailureCount: 0,
      hardFailureCount: 0,
      cadenceClass: "focus",
      reviewState: "unreviewed",
      lastSuccessAt: NOW,
      fairnessCycleKey: "000001",
    });
    const nextMs = Date.parse(result.next_eligible_at ?? "");
    expect(nextMs).toBeGreaterThan(NOW_MS + 12 * HOUR_MS);
    expect(nextMs).toBeLessThanOrEqual(NOW_MS + 12 * HOUR_MS + 15 * 60_000);

    const classification = classifyShadowScheduleTask(
      shadowCompany(TASK_COMPANY),
      "global",
      result.state,
      [emptyAttempt],
      NOW_MS,
    );
    expect(classification).toMatchObject({
      health_state: "valid-empty",
      valid_empty: true,
      low_relevance: false,
      persistence_failure: false,
      transient_failure: false,
      hard_failure: false,
      paused: false,
      review_hold: false,
      lane: "core",
      cadence_class: "focus",
    });
  });
});

describe("shadow schedule low-relevance demotion", () => {
  it("demotes low-relevance sources only after multiple valid samples", () => {
    let state = focusState();
    for (let index = 0; index < 2; index += 1) {
      const result = outcome(
        state,
        shadowAttempt({
          runId: `run-zero-${index}`,
          companyId: TASK_COMPANY,
          selectedAt: NOW,
          completedAt: NOW,
          state: "succeeded",
          newCount: 0,
          persistedCount: 1,
        }),
      );
      expect(result.demoted).toBe(false);
      expect(result.state.cadenceClass).toBe("focus");
      state = result.state;
    }
    expect(state.lowRelevanceCount).toBe(2);

    const failureAfterTwo = outcome(
      state,
      shadowAttempt({
        runId: "run-failed-after-two",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "failed",
        errorClass: "network",
      }),
    );
    expect(failureAfterTwo.demoted).toBe(false);
    expect(failureAfterTwo.state.lowRelevanceCount).toBe(2);
    expect(failureAfterTwo.state.cadenceClass).toBe("focus");

    const third = outcome(
      state,
      shadowAttempt({
        runId: "run-zero-2",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "empty",
        newCount: 0,
        validEmptyCount: 1,
      }),
    );
    expect(third.demoted).toBe(true);
    expect(third.state.lowRelevanceCount).toBe(3);
    expect(third.state.cadenceClass).toBe("background");
    expect(third.state.reviewState).toBe("unreviewed");

    const recovered = outcome(
      third.state,
      shadowAttempt({
        runId: "run-new",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "succeeded",
        newCount: 2,
        persistedCount: 2,
      }),
    );
    expect(recovered.demoted).toBe(false);
    expect(recovered.state.lowRelevanceCount).toBe(0);
    expect(recovered.state.cadenceClass).toBe("focus");
  });
});
