import {
  SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS,
  SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS,
} from "./source-schedule-policy-types";
import {
  SOURCE_SCHEDULE_SHADOW_EVIDENCE_NOTE,
  SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION,
  SOURCE_SCHEDULE_SHADOW_REPORT_VERSION,
  type SourceScheduleShadowReport,
} from "./source-schedule-shadow-report-types";
import { normalizeSourceBaselineWindow } from "./source-baseline-window";

const VALUE_FLAGS = new Set(["--window-start", "--window-end", "--output"]);

export interface SourceScheduleShadowCliArgs {
  windowStart: string;
  windowEnd: string;
  outputPath: string | null;
  dryRun: boolean;
}

export interface SourceScheduleShadowDryRunPlan {
  report_version: typeof SOURCE_SCHEDULE_SHADOW_REPORT_VERSION;
  output_version: typeof SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION;
  read_only: true;
  shadow_only: true;
  production_scheduling_enabled: false;
  dry_run: true;
  window: {
    start: string;
    end: string;
    duration_ms: number;
    duration_days: number;
    utc_normalized: true;
  };
  criteria: string[];
  note: string;
}

export interface SourceScheduleShadowCliDependencies {
  generateReport: (options: {
    windowStart: string;
    windowEnd: string;
  }) => Promise<SourceScheduleShadowReport>;
  writeFile: (path: string, content: string) => void;
  writeStdout: (text: string) => void;
}

export interface SourceScheduleShadowCliResult {
  report: SourceScheduleShadowReport | null;
  wroteOutputPath: string | null;
  dryRun: boolean;
}

export function parseSourceScheduleShadowReportArgs(
  argv: readonly string[],
): SourceScheduleShadowCliArgs {
  let windowStart: string | null = null;
  let windowEnd: string | null = null;
  let outputPath: string | null = null;
  let dryRun = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--dry-run") {
      dryRun = true;
      continue;
    }
    const value = argv[index + 1];
    if (!VALUE_FLAGS.has(token)) {
      throw new Error(`Unknown argument: ${token}`);
    }
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${token}`);
    }
    index += 1;
    if (token === "--window-start") windowStart = value;
    else if (token === "--window-end") windowEnd = value;
    else outputPath = value;
  }

  if (!windowStart || !windowEnd) {
    throw new Error(
      "Usage: source-schedule-shadow-report.ts --window-start <UTC ISO> --window-end <UTC ISO> [--output <path>] [--dry-run]",
    );
  }
  const window = normalizeSourceBaselineWindow(windowStart, windowEnd);
  return {
    windowStart: window.start,
    windowEnd: window.end,
    outputPath,
    dryRun,
  };
}

export function buildSourceScheduleShadowDryRunPlan(
  args: SourceScheduleShadowCliArgs,
): SourceScheduleShadowDryRunPlan {
  const window = normalizeSourceBaselineWindow(args.windowStart, args.windowEnd);
  return {
    report_version: SOURCE_SCHEDULE_SHADOW_REPORT_VERSION,
    output_version: SOURCE_SCHEDULE_SHADOW_OUTPUT_VERSION,
    read_only: true,
    shadow_only: true,
    production_scheduling_enabled: false,
    dry_run: true,
    window: {
      start: window.start,
      end: window.end,
      duration_ms: window.durationMs,
      duration_days: window.durationDays,
      utc_normalized: true,
    },
    criteria: [
      `Frozen UTC window >= ${SHADOW_SCHEDULE_EVIDENCE_REQUIRED_WINDOW_DAYS} days.`,
      `Complete catalog rotations >= ${SHADOW_SCHEDULE_EVIDENCE_REQUIRED_COMPLETE_ROTATIONS}.`,
      "Production activation remains unauthorized.",
    ],
    note: SOURCE_SCHEDULE_SHADOW_EVIDENCE_NOTE,
  };
}

export async function runSourceScheduleShadowReportCli(
  argv: readonly string[],
  dependencies: SourceScheduleShadowCliDependencies,
): Promise<SourceScheduleShadowCliResult> {
  const args = parseSourceScheduleShadowReportArgs(argv);
  if (args.dryRun) {
    dependencies.writeStdout(JSON.stringify(buildSourceScheduleShadowDryRunPlan(args), null, 2));
    return { report: null, wroteOutputPath: null, dryRun: true };
  }
  const report = await dependencies.generateReport({
    windowStart: args.windowStart,
    windowEnd: args.windowEnd,
  });
  const serialized = JSON.stringify(report, null, 2);
  dependencies.writeStdout(serialized);
  let wroteOutputPath: string | null = null;
  if (args.outputPath) {
    dependencies.writeFile(args.outputPath, `${serialized}\n`);
    wroteOutputPath = args.outputPath;
  }
  return { report, wroteOutputPath, dryRun: false };
}
