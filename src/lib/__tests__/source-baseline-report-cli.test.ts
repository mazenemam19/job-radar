import { describe, expect, it, vi } from "vitest";
import { buildSourceBaselineReport } from "../source-baseline-report";
import {
  parseSourceBaselineReportArgs,
  runSourceBaselineReportCli,
} from "../source-baseline-report-cli";

const WINDOW_START = "2026-12-01T00:00:00.000Z";
const WINDOW_END = "2026-12-15T00:00:00.000Z";

describe("frozen baseline report CLI", () => {
  it("requires explicit valid UTC window arguments and normalizes to ISO UTC", () => {
    expect(() => parseSourceBaselineReportArgs([])).toThrow("Usage:");
    expect(() => parseSourceBaselineReportArgs(["--window-start", WINDOW_START])).toThrow("Usage:");
    expect(() =>
      parseSourceBaselineReportArgs([
        "--window-start",
        "2026-12-15T00:00:00Z",
        "--window-end",
        "2026-12-01T00:00:00Z",
      ]),
    ).toThrow("windowStart before windowEnd");
    expect(() =>
      parseSourceBaselineReportArgs(["--window-start", "not-a-date", "--window-end", WINDOW_END]),
    ).toThrow("valid windowStart and windowEnd");
    expect(() =>
      parseSourceBaselineReportArgs([
        "--window-start",
        WINDOW_START,
        "--window-end",
        WINDOW_END,
        "--unknown",
      ]),
    ).toThrow("Unknown argument: --unknown");

    expect(
      parseSourceBaselineReportArgs([
        "--window-start",
        "2026-12-01T02:00:00+02:00",
        "--window-end",
        WINDOW_END,
        "--output",
        "out.json",
      ]),
    ).toEqual({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      outputPath: "out.json",
      dryRun: false,
    });
  });

  it("dry-run prints the frozen window/query plan without querying or writing files", async () => {
    const generateReport = vi.fn();
    const writeFile = vi.fn();
    const stdout: string[] = [];

    const result = await runSourceBaselineReportCli(
      [
        "--window-start",
        WINDOW_START,
        "--window-end",
        WINDOW_END,
        "--output",
        "out.json",
        "--dry-run",
      ],
      {
        generateReport,
        writeFile,
        writeStdout: (text) => stdout.push(text),
      },
    );

    expect(result).toEqual({ report: null, wroteOutputPath: null, dryRun: true });
    expect(generateReport).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(stdout).toHaveLength(1);
    const plan = JSON.parse(stdout[0]);
    expect(plan.dryRun).toBe(true);
    expect(plan.readOnly).toBe(true);
    expect(plan.window.start).toBe(WINDOW_START);
    expect(plan.window.end).toBe(WINDOW_END);
    expect(plan.queries.queries.attempts.sql).toContain(
      `selected_at >= '${WINDOW_START}'::timestamptz`,
    );
    expect(plan.queries.queries.attempts.operation).toBe("select");
  });

  it("prints the frozen report and optionally writes the exact JSON to the local output path", async () => {
    const report = buildSourceBaselineReport({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      generatedAt: WINDOW_END,
      attempts: [],
    });
    const generateReport = vi.fn().mockResolvedValue(report);
    const writeFile = vi.fn();
    const stdout: string[] = [];

    const result = await runSourceBaselineReportCli(
      ["--window-start", WINDOW_START, "--window-end", WINDOW_END, "--output", "baseline.json"],
      {
        generateReport,
        writeFile,
        writeStdout: (text) => stdout.push(text),
      },
    );

    expect(generateReport).toHaveBeenCalledWith({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
    });
    expect(result.dryRun).toBe(false);
    expect(result.report).toBe(report);
    expect(result.wroteOutputPath).toBe("baseline.json");
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile.mock.calls[0][0]).toBe("baseline.json");
    expect(writeFile.mock.calls[0][1]).toBe(`${JSON.stringify(report, null, 2)}\n`);
    expect(JSON.parse(stdout[0]).window.start).toBe(WINDOW_START);
  });

  it("defaults generatedAt to the frozen window end instead of the wall clock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2031-01-01T00:00:00.000Z"));
    try {
      const stdout: string[] = [];
      const result = await runSourceBaselineReportCli(
        ["--window-start", WINDOW_START, "--window-end", WINDOW_END],
        {
          generateReport: async (options) =>
            buildSourceBaselineReport({ ...options, attempts: [] }),
          writeFile: vi.fn(),
          writeStdout: (text) => stdout.push(text),
        },
      );
      expect(result.report?.generatedAt).toBe(WINDOW_END);
      expect(JSON.parse(stdout[0]).generatedAt).toBe(WINDOW_END);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects unzoned window timestamps instead of using the process timezone", () => {
    expect(() =>
      parseSourceBaselineReportArgs([
        "--window-start",
        "2026-12-01T00:00:00",
        "--window-end",
        WINDOW_END,
      ]),
    ).toThrow("explicit UTC timestamps");
  });
});
