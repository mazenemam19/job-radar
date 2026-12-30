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

describe("shadow schedule failure paths", () => {
  it("sends transient and hard/config failures down separate paths", () => {
    const transient = outcome(
      focusState(),
      shadowAttempt({
        runId: "run-transient",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "failed",
        errorClass: "network",
        errorMessage: "timeout",
      }),
    );
    expect(transient.outcome_class).toBe("transient-failure");
    expect(transient.backoff_ms).toBe(30 * 60_000);
    expect(transient.review_entered).toBe(false);
    expect(transient.state).toMatchObject({
      transientFailureCount: 1,
      hardFailureCount: 0,
      reviewState: "unreviewed",
    });
    expect(Date.parse(transient.next_eligible_at ?? "")).toBe(NOW_MS + 30 * 60_000);

    const secondTransient = outcome(
      transient.state,
      shadowAttempt({
        runId: "run-transient-2",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "failed",
        errorClass: "rate_limited",
      }),
    );
    expect(secondTransient.backoff_ms).toBe(60 * 60_000);
    expect(secondTransient.state.transientFailureCount).toBe(2);
    expect(secondTransient.state.hardFailureCount).toBe(0);

    const firstHard = outcome(
      focusState(),
      shadowAttempt({
        runId: "run-hard",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "failed",
        errorClass: "parse_error",
      }),
    );
    expect(firstHard.outcome_class).toBe("hard-failure");
    expect(firstHard.backoff_ms).toBe(0);
    expect(firstHard.review_entered).toBe(false);
    expect(firstHard.state).toMatchObject({
      transientFailureCount: 0,
      hardFailureCount: 1,
      reviewState: "unreviewed",
    });
    expect(firstHard.next_eligible_at).not.toBe(transient.next_eligible_at);

    const secondHard = outcome(
      firstHard.state,
      shadowAttempt({
        runId: "run-hard-2",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "failed",
        errorClass: "invalid_response",
      }),
    );
    expect(secondHard.review_entered).toBe(true);
    expect(secondHard.state.hardFailureCount).toBe(2);
    expect(secondHard.state.transientFailureCount).toBe(0);
    expect(secondHard.state.reviewState).toBe("needs_review");
    expect(secondHard.state.reviewUpdatedAt).toBe(NOW);

    const held = classifyShadowScheduleTask(
      shadowCompany(TASK_COMPANY),
      "global",
      secondHard.state,
      [
        shadowAttempt({
          runId: "run-hard-2",
          companyId: TASK_COMPANY,
          selectedAt: NOW,
          completedAt: NOW,
          state: "failed",
          errorClass: "invalid_response",
        }),
      ],
      NOW_MS,
    );
    expect(held).toMatchObject({
      health_state: "hard-failure",
      hard_failure: true,
      transient_failure: false,
      review_hold: true,
      due: false,
    });
  });
});

describe("shadow schedule persistence failures", () => {
  it("keeps persistence failures separate from transient, hard and low-relevance paths", () => {
    const previous = focusState({
      transientFailureCount: 1,
      hardFailureCount: 1,
      lowRelevanceCount: 1,
      lastSuccessAt: "2026-12-20T00:00:00.000Z",
      fairnessCycleKey: "000004",
    });
    const result = outcome(
      previous,
      shadowAttempt({
        runId: "run-persist",
        companyId: TASK_COMPANY,
        selectedAt: NOW,
        completedAt: NOW,
        state: "persist-failed",
        newCount: 0,
        persistedCount: 1,
        upsertFailureCount: 1,
        partialPersist: true,
      }),
    );
    expect(result.outcome_class).toBe("persistence-failure");
    expect(result.backoff_ms).toBe(0);
    expect(result.demoted).toBe(false);
    expect(result.review_entered).toBe(false);
    expect(result.state).toMatchObject({
      transientFailureCount: 1,
      hardFailureCount: 1,
      lowRelevanceCount: 1,
      lastSuccessAt: "2026-12-20T00:00:00.000Z",
      cadenceClass: "focus",
      reviewState: "unreviewed",
      fairnessCycleKey: "000005",
    });
    expect(Date.parse(result.next_eligible_at ?? "")).toBeGreaterThan(NOW_MS + 12 * HOUR_MS);

    const classification = classifyShadowScheduleTask(
      shadowCompany(TASK_COMPANY),
      "global",
      result.state,
      [
        shadowAttempt({
          runId: "run-persist",
          companyId: TASK_COMPANY,
          selectedAt: NOW,
          completedAt: NOW,
          state: "persist-failed",
          upsertFailureCount: 1,
          partialPersist: true,
        }),
      ],
      NOW_MS,
    );
    expect(classification).toMatchObject({
      health_state: "persistence-failure",
      persistence_failure: true,
      valid_empty: false,
      transient_failure: false,
      hard_failure: false,
      review_hold: false,
    });
  });
});
