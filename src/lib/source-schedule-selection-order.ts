import { parseShadowTimestampMs } from "./source-schedule-classification";
import type {
  ShadowScheduleClassification,
  SourceScheduleStateInput,
} from "./source-schedule-policy-types";
import { shadowTaskKey } from "./source-schedule-yield";
import type { ATSCompanyRow, JobMode } from "./types";

export interface ShadowCatalogTask {
  source: ATSCompanyRow;
  mode: JobMode;
  task_key: string;
}

export interface ClassifiedCandidate {
  classification: ShadowScheduleClassification;
  state: SourceScheduleStateInput | null;
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function compareCatalogTasks(left: ShadowCatalogTask, right: ShadowCatalogTask): number {
  return firstNonZero([
    compareText(left.source.created_at, right.source.created_at),
    compareText(left.source.id, right.source.id),
    left.mode === right.mode ? 0 : left.mode === "local" ? -1 : 1,
  ]);
}

function firstNonZero(values: readonly number[]): number {
  for (const value of values) {
    if (value !== 0) return value;
  }
  return 0;
}

export function buildShadowCatalogTasks(companies: readonly ATSCompanyRow[]): ShadowCatalogTask[] {
  const tasks: ShadowCatalogTask[] = [];
  for (const source of companies) {
    if (!source.is_active) continue;
    if (source.pipeline_local) {
      tasks.push({ source, mode: "local", task_key: shadowTaskKey(source.id, "local") });
    }
    if (source.pipeline_global) {
      tasks.push({ source, mode: "global", task_key: shadowTaskKey(source.id, "global") });
    }
  }
  return tasks.sort(compareCatalogTasks);
}

function compareFairnessCycleKeys(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  const leftNumeric = /^\d+$/.test(left.trim());
  const rightNumeric = /^\d+$/.test(right.trim());
  if (leftNumeric && rightNumeric) {
    return firstNonZero([Number(left) - Number(right), compareText(left, right)]);
  }
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  return compareText(left, right);
}

function compareEligibility(
  left: ShadowScheduleClassification,
  right: ShadowScheduleClassification,
): number {
  const leftMs = parseShadowTimestampMs(left.due_at);
  const rightMs = parseShadowTimestampMs(right.due_at);
  if (leftMs === rightMs) return 0;
  if (leftMs === null) return 1;
  if (rightMs === null) return -1;
  return leftMs - rightMs;
}

function compareCandidateFairness(left: ClassifiedCandidate, right: ClassifiedCandidate): number {
  return compareFairnessCycleKeys(
    left.state?.fairnessCycleKey ?? null,
    right.state?.fairnessCycleKey ?? null,
  );
}

export function compareCoreCandidates(
  left: ClassifiedCandidate,
  right: ClassifiedCandidate,
): number {
  const leftClass = left.classification;
  const rightClass = right.classification;
  return firstNonZero([
    leftClass.pinned === rightClass.pinned ? 0 : leftClass.pinned ? -1 : 1,
    compareEligibility(leftClass, rightClass),
    rightClass.yield.persisted_new_per_attempt - leftClass.yield.persisted_new_per_attempt,
    rightClass.yield.persisted_new_per_request - leftClass.yield.persisted_new_per_request,
    compareCandidateFairness(left, right),
    compareText(leftClass.task_key, rightClass.task_key),
  ]);
}

function compareNeverAttemptedBackground(
  left: ClassifiedCandidate,
  right: ClassifiedCandidate,
): number {
  const leftClass = left.classification;
  const rightClass = right.classification;
  return firstNonZero([
    compareText(leftClass.created_at, rightClass.created_at),
    compareCandidateFairness(left, right),
    compareText(leftClass.task_key, rightClass.task_key),
  ]);
}

function compareAttemptedBackground(left: ClassifiedCandidate, right: ClassifiedCandidate): number {
  const leftClass = left.classification;
  const rightClass = right.classification;
  return firstNonZero([
    compareEligibility(leftClass, rightClass),
    compareCandidateFairness(left, right),
    compareText(leftClass.task_key, rightClass.task_key),
  ]);
}

export function compareBackgroundCandidates(
  left: ClassifiedCandidate,
  right: ClassifiedCandidate,
): number {
  const leftNew = left.classification.never_attempted;
  const rightNew = right.classification.never_attempted;
  if (leftNew !== rightNew) return leftNew ? -1 : 1;
  return leftNew
    ? compareNeverAttemptedBackground(left, right)
    : compareAttemptedBackground(left, right);
}
