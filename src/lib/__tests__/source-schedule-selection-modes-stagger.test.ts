import { describe, expect, it } from "vitest";
import { selectShadowSchedule } from "../source-schedule-selection";
import {
  buildStaggeredInitialDueTimes,
  computeStaggeredNextEligibleAt,
} from "../source-schedule-stagger";
import { HOUR_MS, NOW, NOW_MS, shadowCompany } from "./source-schedule-fixtures";

describe("shadow schedule mode semantics and staggered due times", () => {
  it("preserves local/global mode semantics and excludes inactive or disabled pipelines", () => {
    const dual = shadowCompany("dual", {
      pipeline_local: true,
      pipeline_global: true,
      created_at: "2025-01-01T00:00:00.000Z",
    });
    const inactive = shadowCompany("inactive", { is_active: false });
    const disabled = shadowCompany("disabled", {
      pipeline_local: false,
      pipeline_global: false,
    });
    const selection = selectShadowSchedule({
      companies: [dual, inactive, disabled],
      now: NOW,
    });
    expect(selection.total_active_tasks).toBe(2);
    expect(selection.classifications.map((row) => row.task_key)).toEqual([
      "dual:local",
      "dual:global",
    ]);
    expect([...selection.selected_task_keys].sort()).toEqual(["dual:global", "dual:local"]);

    const anchorMs = NOW_MS;
    const keys = Array.from({ length: 20 }, (_, index) => `source-${index}:global`);
    const staggered = buildStaggeredInitialDueTimes(keys, anchorMs, 12 * HOUR_MS);
    const repeated = buildStaggeredInitialDueTimes(keys, anchorMs, 12 * HOUR_MS);
    expect(staggered).toEqual(repeated);
    expect(new Set(staggered.map((entry) => entry.due_at)).size).toBeGreaterThan(10);
    for (const entry of staggered) {
      expect(entry.due_at_ms).toBeGreaterThanOrEqual(anchorMs);
      expect(entry.due_at_ms).toBeLessThan(anchorMs + 12 * HOUR_MS);
    }
    const nextA = computeStaggeredNextEligibleAt(NOW_MS, "a:global", 12 * HOUR_MS);
    const nextB = computeStaggeredNextEligibleAt(NOW_MS, "b:global", 12 * HOUR_MS);
    expect(Date.parse(nextA)).toBeGreaterThan(NOW_MS + 12 * HOUR_MS);
    expect(Date.parse(nextA)).toBeLessThan(NOW_MS + 12 * HOUR_MS + 15 * 60_000 + 1);
    expect(nextA).not.toBe(nextB);
  });
});
