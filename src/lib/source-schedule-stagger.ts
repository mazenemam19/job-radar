import { createHash } from "node:crypto";
import { SHADOW_SCHEDULE_STAGGER_MAX_MS } from "./source-schedule-policy-types";

export interface StaggeredDueTime {
  task_key: string;
  due_at: string;
  due_at_ms: number;
}

function stableShadowScheduleHash(taskKey: string): number {
  const digest = createHash("sha256").update(taskKey).digest();
  return digest.readUInt32BE(0);
}

function staggerWindowOffsetMs(taskKey: string, windowMs: number): number {
  const safeWindow = Math.floor(windowMs);
  if (!Number.isFinite(safeWindow) || safeWindow <= 0) return 0;
  return stableShadowScheduleHash(taskKey) % safeWindow;
}

export function computeStaggeredNextEligibleAt(
  completedAtMs: number,
  taskKey: string,
  cadenceMs: number,
  staggerMaxMs = SHADOW_SCHEDULE_STAGGER_MAX_MS,
): string {
  const interval = Number.isFinite(cadenceMs) && cadenceMs > 0 ? cadenceMs : 24 * 60 * 60 * 1000;
  const jitterWindow = Math.max(1, Math.min(staggerMaxMs, Math.floor(interval / 8)));
  const offset = staggerWindowOffsetMs(taskKey, jitterWindow);
  return new Date(completedAtMs + interval + offset).toISOString();
}

export function buildStaggeredInitialDueTimes(
  taskKeys: readonly string[],
  anchorMs: number,
  intervalMs: number,
): StaggeredDueTime[] {
  const safeInterval =
    Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 24 * 60 * 60 * 1000;
  return taskKeys.map((taskKey) => {
    const dueMs = anchorMs + staggerWindowOffsetMs(taskKey, safeInterval);
    return {
      task_key: taskKey,
      due_at: new Date(dueMs).toISOString(),
      due_at_ms: dueMs,
    };
  });
}
