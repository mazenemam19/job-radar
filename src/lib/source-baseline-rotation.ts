import { didStart, selectedAtMs } from "./source-baseline-attempts";
import { inferFirstRunStartIndex } from "./source-baseline-rotation-start";
import type { SourceBaselineCatalogSource } from "./source-baseline-report-types";
import { SOURCE_BASELINE_ROTATION_DEFINITION } from "./source-baseline-report-types";
import type {
  SourceBaselineRotation,
  SourceBaselineRotationCoverage,
  SourceBaselineRotationPerSource,
} from "./source-baseline-report-output-types";
import {
  sourceFetchAttemptTaskKey,
  type SourceFetchAttemptRecord,
  type SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";
import type { ATSType, JobMode } from "./types";

interface CanonicalTask {
  key: string;
  companyId: string;
  companyName: string;
  atsType: ATSType;
  slug: string;
  mode: JobMode;
  createdAt: string;
}

interface MappedAttempt {
  attempt: SourceFetchAttemptRecord;
  index: number;
  offset: number;
}

interface RotationSegment {
  runIds: string[];
  firstAttemptAtMs: number;
  lastAttemptAtMs: number;
  perSource: Map<string, SourceBaselineRotationPerSource>;
  coveredStarted: Set<string>;
  coveredSelected: Set<string>;
}

interface TraversalState {
  segments: RotationSegment[];
  currentSegment: RotationSegment | null;
  previousCanonicalIndex: number | null;
}

function compareCanonicalTasks(left: CanonicalTask, right: CanonicalTask): number {
  if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1;
  if (left.companyId !== right.companyId) return left.companyId < right.companyId ? -1 : 1;
  if (left.mode === right.mode) return 0;
  return left.mode === "local" ? -1 : 1;
}

function buildCanonicalTasks(catalog: SourceBaselineCatalogSource[]): CanonicalTask[] {
  const tasks: CanonicalTask[] = [];
  for (const source of catalog) {
    if (!source.isActive) continue;
    if (source.pipelineLocal) {
      tasks.push({
        key: sourceFetchAttemptTaskKey(source.companyId, "local"),
        companyId: source.companyId,
        companyName: source.companyName,
        atsType: source.atsType,
        slug: source.slug,
        mode: "local",
        createdAt: source.createdAt,
      });
    }
    if (source.pipelineGlobal) {
      tasks.push({
        key: sourceFetchAttemptTaskKey(source.companyId, "global"),
        companyId: source.companyId,
        companyName: source.companyName,
        atsType: source.atsType,
        slug: source.slug,
        mode: "global",
        createdAt: source.createdAt,
      });
    }
  }
  return tasks.sort(compareCanonicalTasks);
}

function emptyRotationSegment(): RotationSegment {
  return {
    runIds: [],
    firstAttemptAtMs: Number.POSITIVE_INFINITY,
    lastAttemptAtMs: Number.NEGATIVE_INFINITY,
    perSource: new Map(),
    coveredStarted: new Set(),
    coveredSelected: new Set(),
  };
}

function rotationPerSourceCounts(task: CanonicalTask): SourceBaselineRotationPerSource {
  return {
    key: task.key,
    companyId: task.companyId,
    mode: task.mode,
    selectedCount: 0,
    startedCount: 0,
    succeededCount: 0,
    emptyCount: 0,
    failedCount: 0,
    persistFailedCount: 0,
    skippedCount: 0,
  };
}

function incrementStateCount(
  counts: SourceBaselineRotationPerSource,
  state: SourceFetchAttemptState,
): void {
  if (state === "succeeded") counts.succeededCount += 1;
  else if (state === "empty") counts.emptyCount += 1;
  else if (state === "failed") counts.failedCount += 1;
  else if (state === "persist-failed") counts.persistFailedCount += 1;
  else if (state === "skipped") counts.skippedCount += 1;
}

function addAttemptToSegment(
  segment: RotationSegment,
  task: CanonicalTask,
  attempt: SourceFetchAttemptRecord,
): void {
  const counts = segment.perSource.get(task.key) ?? rotationPerSourceCounts(task);
  counts.selectedCount += 1;
  segment.coveredSelected.add(task.key);
  if (didStart(attempt)) {
    counts.startedCount += 1;
    segment.coveredStarted.add(task.key);
  }
  incrementStateCount(counts, attempt.state);
  segment.perSource.set(task.key, counts);
  const attemptMs = selectedAtMs(attempt);
  segment.firstAttemptAtMs = Math.min(segment.firstAttemptAtMs, attemptMs);
  segment.lastAttemptAtMs = Math.max(segment.lastAttemptAtMs, attemptMs);
}

function appendAttempt(
  state: TraversalState,
  runId: string,
  item: MappedAttempt,
  task: CanonicalTask,
  taskCount: number,
): void {
  if (
    state.currentSegment &&
    state.previousCanonicalIndex !== null &&
    state.previousCanonicalIndex === taskCount - 1 &&
    item.index < state.previousCanonicalIndex
  ) {
    state.segments.push(state.currentSegment);
    state.currentSegment = null;
  }
  if (!state.currentSegment) state.currentSegment = emptyRotationSegment();
  const current = state.currentSegment;
  if (current.runIds[current.runIds.length - 1] !== runId) current.runIds.push(runId);
  addAttemptToSegment(current, task, item.attempt);
  state.previousCanonicalIndex = item.index;
}

function groupRuns(attempts: SourceFetchAttemptRecord[]) {
  const runGroups = new Map<string, SourceFetchAttemptRecord[]>();
  for (const attempt of attempts) {
    const current = runGroups.get(attempt.runId);
    if (current) current.push(attempt);
    else runGroups.set(attempt.runId, [attempt]);
  }
  return [...runGroups.entries()]
    .map(([runId, runAttempts]) => ({
      runId,
      attempts: runAttempts,
      earliestMs: Math.min(...runAttempts.map(selectedAtMs)),
    }))
    .sort((left, right) =>
      left.earliestMs !== right.earliestMs
        ? left.earliestMs - right.earliestMs
        : left.runId.localeCompare(right.runId),
    );
}

function mapRunAttempts(
  run: { runId: string; attempts: SourceFetchAttemptRecord[] },
  taskCount: number,
  startIndex: number,
  canonicalByKey: Map<string, { task: CanonicalTask; index: number }>,
  orphanTaskKeys: Set<string>,
): MappedAttempt[] {
  const mapped: MappedAttempt[] = [];
  for (const attempt of run.attempts) {
    const key = sourceFetchAttemptTaskKey(attempt.companyId, attempt.mode);
    const found = canonicalByKey.get(key);
    if (!found) {
      orphanTaskKeys.add(key);
      continue;
    }
    const offset = taskCount > 0 ? (found.index - startIndex + taskCount) % taskCount : 0;
    mapped.push({ attempt, index: found.index, offset });
  }
  return mapped.sort((left, right) =>
    left.offset !== right.offset ? left.offset - right.offset : left.index - right.index,
  );
}

function advanceCursor(mapped: MappedAttempt[], cursorIndex: number): number {
  let expectedOffset = 0;
  let lastStarted: number | null = null;
  for (const item of mapped) {
    if (item.offset !== expectedOffset) break;
    if (!didStart(item.attempt)) break;
    lastStarted = item.index;
    expectedOffset += 1;
  }
  return lastStarted ?? cursorIndex;
}

function finalizeRotation(
  segment: RotationSegment,
  rotationIndex: number,
  canonicalTasks: CanonicalTask[],
  taskCount: number,
): SourceBaselineRotation {
  const perSource = canonicalTasks.map((task) => {
    const existing = segment.perSource.get(task.key);
    return existing ? { ...existing } : rotationPerSourceCounts(task);
  });
  const uncoveredStartedTaskKeys = canonicalTasks
    .filter((task) => !segment.coveredStarted.has(task.key))
    .map((task) => task.key);
  return {
    rotationIndex,
    runIds: [...segment.runIds],
    firstAttemptAt: new Date(segment.firstAttemptAtMs).toISOString(),
    lastAttemptAt: new Date(segment.lastAttemptAtMs).toISOString(),
    complete: taskCount > 0 && canonicalTasks.every((task) => segment.coveredStarted.has(task.key)),
    canonicalTaskCount: taskCount,
    selectedTaskCount: segment.coveredSelected.size,
    startedTaskCount: segment.coveredStarted.size,
    uncoveredStartedTaskKeys,
    perSource,
  };
}

export function canonicalCatalogTaskKeys(catalog: SourceBaselineCatalogSource[]): string[] {
  return buildCanonicalTasks(catalog).map((task) => task.key);
}

export function buildRotationCoverage(
  attempts: SourceFetchAttemptRecord[],
  catalog: SourceBaselineCatalogSource[] | undefined,
): SourceBaselineRotationCoverage {
  if (!catalog) {
    return {
      available: false,
      reason: "Catalog snapshot not provided; cursor rotation coverage is unavailable.",
      definition: SOURCE_BASELINE_ROTATION_DEFINITION,
      canonicalTaskCount: 0,
      rotationCount: 0,
      completeRotationCount: 0,
      orphanTaskKeys: [],
      rotations: [],
    };
  }
  const canonicalTasks = buildCanonicalTasks(catalog);
  const taskCount = canonicalTasks.length;
  const canonicalByKey = new Map(canonicalTasks.map((task, index) => [task.key, { task, index }]));
  const taskIndexByKey = new Map(canonicalTasks.map((task, index) => [task.key, index]));
  const orphanTaskKeys = new Set<string>();
  const traversal: TraversalState = {
    segments: [],
    currentSegment: null,
    previousCanonicalIndex: null,
  };
  let cursorIndex = -1;

  for (const run of groupRuns(attempts)) {
    const startIndex =
      cursorIndex === -1
        ? inferFirstRunStartIndex(run.attempts, taskIndexByKey, taskCount)
        : taskCount > 0
          ? (cursorIndex + 1 + taskCount) % taskCount
          : 0;
    const mapped = mapRunAttempts(run, taskCount, startIndex, canonicalByKey, orphanTaskKeys);
    for (const item of mapped) {
      const found = canonicalByKey.get(
        sourceFetchAttemptTaskKey(item.attempt.companyId, item.attempt.mode),
      );
      if (found) appendAttempt(traversal, run.runId, item, found.task, taskCount);
    }
    cursorIndex = advanceCursor(mapped, cursorIndex);
  }
  if (traversal.currentSegment) traversal.segments.push(traversal.currentSegment);

  const rotations = traversal.segments.map((segment, index) =>
    finalizeRotation(segment, index, canonicalTasks, taskCount),
  );
  return {
    available: true,
    reason: null,
    definition: SOURCE_BASELINE_ROTATION_DEFINITION,
    canonicalTaskCount: taskCount,
    rotationCount: rotations.length,
    completeRotationCount: rotations.filter((rotation) => rotation.complete).length,
    orphanTaskKeys: [...orphanTaskKeys].sort((a, b) => a.localeCompare(b)),
    rotations,
  };
}
