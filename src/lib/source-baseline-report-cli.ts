import {
  buildSourceBaselineQueryMetadata,
  normalizeSourceBaselineWindow,
} from "./source-baseline-window";
import type {
  SourceBaselineQueryMetadata,
  SourceBaselineReport,
} from "./source-baseline-report-output-types";
import {
  SOURCE_BASELINE_OUTPUT_VERSION,
  SOURCE_BASELINE_REPORT_VERSION,
} from "./source-baseline-report-types";

const VALUE_FLAGS = new Set(["--window-start", "--window-end", "--output"]);

export interface SourceBaselineCliArgs {
  windowStart: string;
  windowEnd: string;
  outputPath: string | null;
  dryRun: boolean;
}

export interface SourceBaselineDryRunPlan {
  reportVersion: typeof SOURCE_BASELINE_REPORT_VERSION;
  outputVersion: typeof SOURCE_BASELINE_OUTPUT_VERSION;
  readOnly: true;
  dryRun: true;
  window: {
    start: string;
    end: string;
    durationMs: number;
    durationDays: number;
    utcNormalized: true;
  };
  queries: SourceBaselineQueryMetadata;
}

export interface SourceBaselineCliDependencies {
  generateReport: (options: {
    windowStart: string;
    windowEnd: string;
    generatedAt?: string;
  }) => Promise<SourceBaselineReport>;
  writeFile: (path: string, content: string) => void;
  writeStdout: (text: string) => void;
  now?: () => string;
}

export interface SourceBaselineCliResult {
  report: SourceBaselineReport | null;
  wroteOutputPath: string | null;
  dryRun: boolean;
}

export function parseSourceBaselineReportArgs(
  argv: readonly string[],
): SourceBaselineCliArgs {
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
      "Usage: source-baseline-report.ts --window-start <UTC ISO> --window-end <UTC ISO> [--output <path>] [--dry-run]",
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

export function buildSourceBaselineDryRunPlan(
  args: SourceBaselineCliArgs,
): SourceBaselineDryRunPlan {
  const window = normalizeSourceBaselineWindow(args.windowStart, args.windowEnd);
  return {
    reportVersion: SOURCE_BASELINE_REPORT_VERSION,
    outputVersion: SOURCE_BASELINE_OUTPUT_VERSION,
    readOnly: true,
    dryRun: true,
    window: {
      start: window.start,
      end: window.end,
      durationMs: window.durationMs,
      durationDays: window.durationDays,
      utcNormalized: true,
    },
    queries: buildSourceBaselineQueryMetadata(window.start, window.end),
  };
}

export async function runSourceBaselineReportCli(
  argv: readonly string[],
  dependencies: SourceBaselineCliDependencies,
): Promise<SourceBaselineCliResult> {
  const args = parseSourceBaselineReportArgs(argv);
  if (args.dryRun) {
    const plan = buildSourceBaselineDryRunPlan(args);
    dependencies.writeStdout(JSON.stringify(plan, null, 2));
    return { report: null, wroteOutputPath: null, dryRun: true };
  }

  const report = await dependencies.generateReport({
    windowStart: args.windowStart,
    windowEnd: args.windowEnd,
    generatedAt: dependencies.now ? dependencies.now() : undefined,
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
