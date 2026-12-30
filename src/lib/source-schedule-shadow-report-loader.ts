import type { createAdminClient } from "./supabase/admin";
import { normalizeSourceBaselineWindow } from "./source-baseline-window";
import { buildSourceScheduleShadowReport } from "./source-schedule-shadow-report";
import { loadShadowCatalog, loadShadowScheduleObservations } from "./source-schedule-shadow-store";
import type {
  SourceScheduleShadowReport,
  SourceScheduleShadowReportInput,
} from "./source-schedule-shadow-report-types";

type AdminDb = ReturnType<typeof createAdminClient>;

export interface SourceScheduleShadowReportOptions {
  windowStart: string;
  windowEnd: string;
  generatedAt?: string;
}

export async function loadSourceScheduleShadowReportInput(
  db: AdminDb,
  options: SourceScheduleShadowReportOptions,
): Promise<SourceScheduleShadowReportInput> {
  const window = normalizeSourceBaselineWindow(options.windowStart, options.windowEnd);
  const [observations, catalog] = await Promise.all([
    loadShadowScheduleObservations(db, window.start, window.end),
    loadShadowCatalog(db),
  ]);
  return {
    window_start: window.start,
    window_end: window.end,
    generated_at: options.generatedAt,
    observations,
    catalog,
  };
}

export async function generateSourceScheduleShadowReport(
  db: AdminDb,
  options: SourceScheduleShadowReportOptions,
): Promise<SourceScheduleShadowReport> {
  const input = await loadSourceScheduleShadowReportInput(db, options);
  return buildSourceScheduleShadowReport(input);
}
