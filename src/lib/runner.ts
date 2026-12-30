import { randomUUID } from "crypto";
import { createAdminClient } from "./supabase/admin";
import { fetchAllCompanyJobs } from "./cron/fetch-jobs";
import { upsertRawJobsWithOutcomes } from "./cron/upsert-raw-jobs";
import { pruneStaleUntrackedRawJobs } from "./cron/prune-raw-jobs";
import { sendScanNotifications } from "./cron/send-scan-notifications";
import {
  loadWorkableStateFromDB,
  flushWorkable429sToDB,
  flushDomainCountsToDB,
} from "./sources/ats-utils";
import {
  flushSmartRecruitersHydrationsToDB,
  loadKnownSmartRecruitersJobsFromDB,
  loadKnownWorkableJobsFromDB,
} from "./sources/ats/known-jobs";
import { resetSmartRecruitersDetailBudget } from "./sources/ats/smart-recruiters";
import { loadDispatchCursorFromDB, flushDispatchCursorToDB } from "./cron/dispatch-cursor";
import { recordSourceFetchAttemptsForRun } from "./cron/source-fetch-attempts-run";
import { isSourceFetchTelemetryEnabled } from "./cron/source-fetch-attempt-types";
import { recordSourceScheduleShadowObservation } from "./source-schedule-shadow-recorder";
import type { ATSCompanyRow, CronRunResult } from "./types";

const FETCH_TIME_BUDGET_MS = 270_000;

const HARD_FETCH_CUTOFF_MS = 250_000;

/** The email phase may compute per-user candidate sets; stop starting new
 *  per-user work once this is reached so the phase stays inside the route's
 *  maxDuration (300s) — later users are skipped (the alert only ever carries
 *  confirmed candidate jobs, so there is no lightweight fallback to send). */
const EMAIL_PHASE_DEADLINE_MS = 290_000;
const SHADOW_RECORDING_DEADLINE_MS = 295_000;
const SHADOW_RECORDING_TIMEOUT_MS = 4_000;

async function recordShadowObservationBounded(input: {
  db: ReturnType<typeof createAdminClient>;
  runId: string;
  observedAt: string;
  companies: ATSCompanyRow[];
  actualSelectedTaskKeys: string[];
  startMs: number;
}): Promise<void> {
  if (Date.now() >= input.startMs + SHADOW_RECORDING_DEADLINE_MS) {
    console.warn("[cron] shadow schedule observation skipped: time budget exceeded");
    return;
  }
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      recordSourceScheduleShadowObservation({
        db: input.db,
        runId: input.runId,
        observedAt: input.observedAt,
        companies: input.companies,
        actualSelectedTaskKeys: input.actualSelectedTaskKeys,
      }),
      new Promise<void>((resolve) => {
        timeoutHandle = setTimeout(() => {
          console.warn("[cron] shadow schedule observation skipped: timeout");
          resolve();
        }, SHADOW_RECORDING_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

/** Pushes message onto errors if non-null. Keeps null-check branches out of runCronJob itself. */
function pushError(errors: string[], message: string | null): void {
  if (message) errors.push(message);
}

function resolveRunId(options?: { runId?: string | null }): string {
  const trimmed = options?.runId?.trim();
  return trimmed ? trimmed : randomUUID();
}

/**
 * Runs the global cron job:
 *  1. Fetches one bounded, rotating batch of active companies
 *  2. Calls ATS fetchers in parallel (concurrency-limited)
 *  3. Upserts all fetched jobs into public.raw_jobs via the lineage RPC
 *     (jr_upsert_raw_jobs; plain upsert when RAW_JOB_LINEAGE_ENABLED disables it)
 *  4. Prunes untracked jobs unseen for 90 days
 *  5. Bumps app_config.last_cron_at → invalidates all user caches
 *  6. Logs the run in public.cron_logs_v2
 *
 * User-specific Gemini filtering happens lazily on dashboard load ("Lazy C").
 */
export async function runCronJob(
  trigger: "github_actions" | "vercel_cron" | "manual",
  options?: { runId?: string | null },
): Promise<CronRunResult> {
  const db = createAdminClient();
  const startMs = Date.now();
  const runId = resolveRunId(options);
  const telemetryEnabled = isSourceFetchTelemetryEnabled();
  console.log(`[cron] run started (trigger=${trigger}, run_id=${runId})`);

  const { data: companies, error: companiesError } = await db
    .from("ats_companies")
    .select("*")
    .eq("is_active", true);
  console.log(
    `[cron] loaded ${companies?.length ?? 0} active companies (+${Date.now() - startMs}ms)`,
  );

  await loadWorkableStateFromDB();
  console.log(`[cron] workable state loaded (+${Date.now() - startMs}ms)`);

  await loadKnownWorkableJobsFromDB();
  console.log(`[cron] known workable jobs loaded (+${Date.now() - startMs}ms)`);

  await loadKnownSmartRecruitersJobsFromDB();
  resetSmartRecruitersDetailBudget();
  console.log(`[cron] known smartrecruiters jobs loaded (+${Date.now() - startMs}ms)`);

  await loadDispatchCursorFromDB();
  console.log(`[cron] dispatch cursor loaded (+${Date.now() - startMs}ms)`);

  if (companiesError || !companies?.length) {
    const msg = companiesError?.message ?? "No active companies found";
    return {
      total_fetched: 0,
      duration_ms: Date.now() - startMs,
      errors: [`Failed to load companies: ${msg}`],
      warnings: [],
      source_health: {},
      trigger,
    };
  }

  const deadline = startMs + FETCH_TIME_BUDGET_MS;
  const hardCutoffAt = startMs + HARD_FETCH_CUTOFF_MS;
  console.log(
    `[cron] fetch phase starting, deadline in ${deadline - Date.now()}ms, ` +
      `hard cutoff in ${hardCutoffAt - Date.now()}ms (+${Date.now() - startMs}ms)`,
  );
  const fetchResult = await fetchAllCompanyJobs(
    companies as ATSCompanyRow[],
    deadline,
    hardCutoffAt,
    undefined,
    { runId, trigger, telemetryEnabled },
  );
  const { allJobs, sourceHealth, errors, warnings } = fetchResult;
  console.log(
    `[cron] fetch phase done: ${allJobs.length} jobs, ${errors.length} errors, ${warnings.length} warnings (+${Date.now() - startMs}ms)`,
  );

  const upsertReport = await upsertRawJobsWithOutcomes(db, allJobs, { runId });
  errors.push(...upsertReport.errors);
  const insertedCount = upsertReport.outcomes.filter((row) => row.outcome === "inserted").length;
  const changedCount = upsertReport.outcomes.filter((row) => row.outcome === "changed").length;
  const unchangedCount = upsertReport.outcomes.filter((row) => row.outcome === "unchanged").length;
  console.log(
    `[cron] upsert done: inserted=${insertedCount} changed=${changedCount} unchanged=${unchangedCount} ` +
      `non_persisted=${upsertReport.nonPersistedIds.length} lineage=${upsertReport.lineageEnabled} ` +
      `(+${Date.now() - startMs}ms)`,
  );
  const nonPersistedIds = new Set(upsertReport.nonPersistedIds);
  const persistedIds = upsertReport.lineageEnabled
    ? new Set(upsertReport.outcomes.map((row) => row.id))
    : new Set(allJobs.map((job) => job.id).filter((id) => !nonPersistedIds.has(id)));
  const smartRecruitersFlushErrors = await flushSmartRecruitersHydrationsToDB({ persistedIds });
  errors.push(...smartRecruitersFlushErrors);

  const sourceAttemptTelemetry = await recordSourceFetchAttemptsForRun({
    db,
    attempts: fetchResult.attempts,
    upsertReport,
    warnings,
    enabled: telemetryEnabled,
    startMs,
  });

  const prune = await pruneStaleUntrackedRawJobs(db);
  if (!prune.ok) {
    errors.push(`Failed to prune stale raw jobs: ${prune.error}`);
    console.error(`[cron] raw-job prune failed: ${prune.error} (+${Date.now() - startMs}ms)`);
  } else {
    console.log(
      `[cron] pruned ${prune.deletedCount} stale untracked raw jobs (+${Date.now() - startMs}ms)`,
    );
  }

  const { error: configError } = await db
    .from("app_config")
    .update({ last_cron_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", 1);

  if (configError) {
    errors.push(`Failed to update app_config: ${configError.message}`);
    console.error(
      `[cron] app_config update failed: ${configError.message} (+${Date.now() - startMs}ms)`,
    );
  } else {
    console.log(`[cron] app_config updated (+${Date.now() - startMs}ms)`);
  }

  await flushWorkable429sToDB();
  console.log(`[cron] workable 429 flush done (+${Date.now() - startMs}ms)`);

  await flushDomainCountsToDB();
  console.log(`[cron] domain counts flush done (+${Date.now() - startMs}ms)`);

  pushError(errors, await flushDispatchCursorToDB());
  console.log(`[cron] dispatch cursor flush done (+${Date.now() - startMs}ms)`);

  const durationMs = Date.now() - startMs;

  const { error: logError } = await db.from("cron_logs_v2").insert({
    run_id: runId,
    run_at: new Date().toISOString(),
    total_fetched: allJobs.length,
    duration_ms: durationMs,
    errors: errors.length ? errors : null,
    warnings: warnings.length ? warnings : null,
    source_health: sourceHealth,
    trigger,
  });

  if (logError) {
    console.error(
      `[cron] cron_logs_v2 insert failed: ${logError.message} (+${Date.now() - startMs}ms)`,
    );
  } else {
    console.log(`[cron] cron_logs_v2 insert done (+${Date.now() - startMs}ms)`);
  }

  await recordShadowObservationBounded({
    db,
    runId,
    observedAt: new Date(startMs).toISOString(),
    companies: companies as ATSCompanyRow[],
    actualSelectedTaskKeys: fetchResult.selectedTaskKeys,
    startMs,
  });

  console.log(`[cron] email phase starting (+${Date.now() - startMs}ms)`);
  const { emailResults, errors: emailErrors } = await sendScanNotifications(
    db,
    startMs + EMAIL_PHASE_DEADLINE_MS,
  );
  errors.push(...emailErrors);
  console.log(`[cron] run complete (+${Date.now() - startMs}ms)`);

  return {
    total_fetched: allJobs.length,
    duration_ms: durationMs,
    errors,
    warnings,
    source_health: sourceHealth,
    trigger,
    email_results: emailResults,
    source_attempt_telemetry: sourceAttemptTelemetry,
  };
}

/**
 * Checks if the user's job cache is stale (older than the last cron run).
 * If stale, returns false so the dashboard can trigger a rebuild.
 */
export async function isCacheFresh(userId: string): Promise<boolean> {
  const db = createAdminClient();

  const [{ data: config }, { data: cache }] = await Promise.all([
    db.from("app_config").select("last_cron_at").eq("id", 1).single(),
    db.from("user_jobs_cache").select("cached_at").eq("user_id", userId).single(),
  ]);

  if (!cache?.cached_at) return false;
  if (!config?.last_cron_at) return true;

  return cache.cached_at > config.last_cron_at;
}
