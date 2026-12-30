import { randomUUID } from "crypto";
import { fetchCompany } from "../ats-bridge";
import { WORKABLE_LANE_COUNT } from "../sources/ats/workable";
import {
  createAtsRequestTelemetryCollector,
  runWithAtsRequestTelemetry,
  type AtsRequestTelemetryCollector,
} from "../sources/ats/request-telemetry";
import {
  createSourceFetchAttemptDraft,
  markSourceFetchAttemptSkipped,
  settleSourceFetchAttempt,
} from "./source-fetch-attempts";
import {
  isSourceFetchTelemetryEnabled,
  sourceFetchAttemptTaskKey,
  type CronRunTrigger,
  type SourceFetchAttemptDraft,
} from "./source-fetch-attempt-types";
import {
  buildScheduledTasks,
  recordDispatchCursor,
  sortAndRotateTasks,
  type ScheduledFetchTask,
} from "./dispatch-cursor";
import type { ATSCompanyRow, CronRunResult, JobMode, RawJob } from "../types";

const CONCURRENCY_LIMIT = 8;
const WORKABLE_CONCURRENCY_LIMIT = WORKABLE_LANE_COUNT;

export const DEFAULT_TASK_BATCH_SIZE = 40;

export function taskBatchSize(value = process.env.CRON_TASK_BATCH_SIZE): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100
    ? parsed
    : DEFAULT_TASK_BATCH_SIZE;
}

export async function withConcurrencyLimit<T>(
  tasks: Array<() => Promise<T>>,
  limit: number,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (nextIndex < tasks.length) {
      const index = nextIndex++;
      results[index] = await tasks[index]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return results;
}

interface CompanyFetchOutcome {
  company: string;
  mode: JobMode;
  jobs: RawJob[];
  error: string | null;
  warnings?: string[];
  rawCount?: number;
}

interface FetchTaskResult extends CompanyFetchOutcome {
  completed: boolean;
}

interface AttemptTracking {
  attempt: SourceFetchAttemptDraft | null;
  collector: AtsRequestTelemetryCollector | null;
}

export interface FetchAllCompanyJobsOptions {
  runId?: string;
  trigger?: CronRunTrigger;
  telemetryEnabled?: boolean;
}

export interface FetchAllCompanyJobsResult {
  allJobs: RawJob[];
  sourceHealth: CronRunResult["source_health"];
  errors: string[];
  warnings: string[];
  attempts: SourceFetchAttemptDraft[];
  selectedTaskKeys: string[];
}

interface ResolvedFetchOptions {
  telemetryEnabled: boolean;
  runId: string;
  trigger: CronRunTrigger;
}

function resolveFetchOptions(options: FetchAllCompanyJobsOptions): ResolvedFetchOptions {
  return {
    telemetryEnabled: options.telemetryEnabled ?? isSourceFetchTelemetryEnabled(),
    runId: options.runId?.trim() || randomUUID(),
    trigger: options.trigger ?? "manual",
  };
}

function createAttemptTracking(
  task: ScheduledFetchTask,
  resolved: ResolvedFetchOptions,
  selectedAt: string,
): AttemptTracking {
  if (!resolved.telemetryEnabled) return { attempt: null, collector: null };
  const collector = createAtsRequestTelemetryCollector();
  return {
    collector,
    attempt: createSourceFetchAttemptDraft(
      {
        runId: resolved.runId,
        trigger: resolved.trigger,
        companyId: task.row.id,
        companyName: task.row.name,
        atsType: task.row.ats,
        slug: task.row.slug,
        mode: task.mode,
        selectedAt,
      },
      collector.summary(),
    ),
  };
}

async function runFetchOutcome(
  row: ATSCompanyRow,
  mode: JobMode,
  signal: AbortSignal,
  tracking: AttemptTracking,
): Promise<CompanyFetchOutcome> {
  try {
    return tracking.collector
      ? await runWithAtsRequestTelemetry(tracking.collector, () => fetchCompany(row, mode, signal))
      : await fetchCompany(row, mode, signal);
  } catch (err) {
    return {
      company: row.name,
      mode,
      jobs: [],
      error: err instanceof Error ? err.message : String(err),
      rawCount: 0,
    };
  }
}

function makeFetchTask(
  task: ScheduledFetchTask,
  deadline: number,
  signal: AbortSignal,
  onStart: (task: ScheduledFetchTask) => void,
  onSettle: (task: ScheduledFetchTask, result: FetchTaskResult) => void,
  tracking: AttemptTracking = { attempt: null, collector: null },
): () => Promise<FetchTaskResult> {
  return async () => {
    const { row, mode } = task;
    if (signal.aborted || Date.now() >= deadline) {
      if (tracking.attempt) markSourceFetchAttemptSkipped(tracking.attempt);
      const result: FetchTaskResult = {
        company: row.name,
        mode,
        jobs: [],
        error: "Skipped — time budget exceeded",
        completed: false,
      };
      onSettle(task, result);
      return result;
    }
    onStart(task);
    const startedAtMs = Date.now();
    if (tracking.attempt) tracking.attempt.startedAt = new Date(startedAtMs).toISOString();
    const result = await runFetchOutcome(row, mode, signal, tracking);
    if (tracking.attempt && tracking.collector) {
      settleSourceFetchAttempt(
        tracking.attempt,
        tracking.collector,
        result,
        signal.aborted,
        startedAtMs,
      );
    }
    const completed: FetchTaskResult = { ...result, completed: !signal.aborted };
    onSettle(task, completed);
    return completed;
  };
}

/** Fetch one bounded, persisted batch. The hard cutoff cancels queued,
 * retrying, and network work through the fetcher signal rather than leaving
 * it alive after the cron returns. */
export async function fetchAllCompanyJobs(
  companies: ATSCompanyRow[],
  deadline: number,
  hardCutoffAt: number,
  batchSize = taskBatchSize(),
  options: FetchAllCompanyJobsOptions = {},
): Promise<FetchAllCompanyJobsResult> {
  const allJobs: RawJob[] = [];
  const sourceHealth: CronRunResult["source_health"] = {};
  const errors: string[] = [];
  const warnings: string[] = [];
  const attempts: SourceFetchAttemptDraft[] = [];
  const controller = new AbortController();
  const selectedTasks = sortAndRotateTasks(buildScheduledTasks(companies)).slice(0, batchSize);
  const startedTaskKeys = new Set<string>();
  const resolved = resolveFetchOptions(options);
  const selectedAt = new Date().toISOString();

  function recordResult(task: ScheduledFetchTask, result: FetchTaskResult): void {
    const healthKey = `${result.company}:${result.mode}`;
    if (result.error) {
      errors.push(`${result.company} (${result.mode}): ${result.error}`);
      sourceHealth[healthKey] = { company: result.company, fetched: 0, errors: 1 };
    } else {
      allJobs.push(...result.jobs);
      sourceHealth[healthKey] = { company: result.company, fetched: result.jobs.length, errors: 0 };
    }
    for (const warning of result.warnings ?? [])
      warnings.push(`${result.company} (${result.mode}): ${warning}`);
  }

  const workableTasks: Array<() => Promise<FetchTaskResult>> = [];
  const otherTasks: Array<() => Promise<FetchTaskResult>> = [];
  for (const task of selectedTasks) {
    const tracking = createAttemptTracking(task, resolved, selectedAt);
    if (tracking.attempt) attempts.push(tracking.attempt);
    const fetchTask = makeFetchTask(
      task,
      deadline,
      controller.signal,
      (startedTask) => startedTaskKeys.add(`${startedTask.row.id}:${startedTask.mode}`),
      recordResult,
      tracking,
    );
    (task.row.ats === "workable" ? workableTasks : otherTasks).push(fetchTask);
  }

  const dispatchComplete = Promise.all([
    withConcurrencyLimit(workableTasks, WORKABLE_CONCURRENCY_LIMIT),
    withConcurrencyLimit(otherTasks, CONCURRENCY_LIMIT),
  ]);
  const remaining = Math.max(0, hardCutoffAt - Date.now());
  let cutoffTimer: ReturnType<typeof setTimeout> | undefined;
  const cutoff = new Promise<"cutoff">((resolve) => {
    cutoffTimer = setTimeout(() => resolve("cutoff"), remaining);
  });
  const outcome = await Promise.race([dispatchComplete.then(() => "complete" as const), cutoff]);
  if (cutoffTimer) clearTimeout(cutoffTimer);
  if (outcome === "cutoff") {
    console.warn("[cron] fetch hard cutoff reached; aborting remaining ATS requests");
    controller.abort();
    await dispatchComplete;
  }
  recordDispatchCursor(selectedTasks, startedTaskKeys);
  return {
    allJobs,
    sourceHealth,
    errors,
    warnings,
    attempts,
    selectedTaskKeys: selectedTasks.map((task) =>
      sourceFetchAttemptTaskKey(task.row.id, task.mode),
    ),
  };
}
