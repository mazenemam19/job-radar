import type { createAdminClient } from "../supabase/admin";
import type { CronRunResult } from "../types";
import type { RawJobUpsertReport } from "./upsert-raw-jobs";
import { flushSourceFetchAttemptsToDB } from "./source-fetch-attempts";
import { finalizeSourceFetchAttempts } from "./source-fetch-attempts-persistence";
import type { SourceFetchAttemptDraft } from "./source-fetch-attempt-types";

export type SourceAttemptTelemetrySummary = NonNullable<CronRunResult["source_attempt_telemetry"]>;

export interface RecordSourceFetchAttemptsInput {
  db: ReturnType<typeof createAdminClient>;
  attempts: SourceFetchAttemptDraft[];
  upsertReport: RawJobUpsertReport;
  warnings: string[];
  enabled: boolean;
  startMs: number;
}

const EMPTY_SUMMARY: SourceAttemptTelemetrySummary = {
  enabled: false,
  attempt_count: 0,
  db_ms: 0,
  overhead_ms: 0,
  logging_ms: 0,
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function recordSourceFetchAttemptsForRun(
  input: RecordSourceFetchAttemptsInput,
): Promise<SourceAttemptTelemetrySummary> {
  if (!input.enabled) return { ...EMPTY_SUMMARY };
  try {
    const telemetryStartedAt = Date.now();
    const finalizedAttempts = finalizeSourceFetchAttempts(input.attempts, input.upsertReport);
    const persistStartedAt = Date.now();
    const flush = await flushSourceFetchAttemptsToDB(input.db, finalizedAttempts);
    const persistMs = Math.max(0, Date.now() - persistStartedAt);
    if (!flush.ok) input.warnings.push(`Source fetch telemetry flush failed: ${flush.error}`);
    const logStartedAt = Date.now();
    console.log(
      `[cron] source fetch attempts persisted: attempts=${finalizedAttempts.length} ` +
        `status=${flush.ok ? "ok" : "failed"} db_ms=${flush.dbMs} persist_ms=${persistMs} ` +
        `(+${Date.now() - input.startMs}ms)`,
    );
    const loggingMs = Math.max(0, Date.now() - logStartedAt);
    return {
      enabled: true,
      attempt_count: finalizedAttempts.length,
      db_ms: flush.dbMs,
      overhead_ms: Math.max(0, Date.now() - telemetryStartedAt),
      logging_ms: loggingMs,
    };
  } catch (err) {
    const message = errorMessage(err);
    input.warnings.push(`Source fetch telemetry failed: ${message}`);
    console.error(`[cron] source fetch telemetry failed: ${message}`);
    return { ...EMPTY_SUMMARY, enabled: true };
  }
}
