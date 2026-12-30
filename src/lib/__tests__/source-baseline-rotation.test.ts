import { describe, expect, it } from "vitest";
import { buildRotationCoverage } from "../source-baseline-rotation";
import type { SourceBaselineCatalogSource } from "../source-baseline-report-types";
import type { SourceFetchAttemptRecord } from "../cron/source-fetch-attempt-types";
import { attempt, atDay } from "./source-baseline-fixtures-base";

function catalogOf(count: number): SourceBaselineCatalogSource[] {
  return Array.from({ length: count }, (_, index) => ({
    companyId: `c${index + 1}`,
    companyName: `Company c${index + 1}`,
    atsType: "greenhouse",
    slug: `slug-c${index + 1}`,
    createdAt: `2026-11-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
    pipelineLocal: false,
    pipelineGlobal: true,
    isActive: true,
  }));
}

function runAttempts(
  runId: string,
  day: number,
  tasks: Array<{ index: number; state?: SourceFetchAttemptRecord["state"] }>,
): SourceFetchAttemptRecord[] {
  const selectedAt = atDay(day);
  return tasks.map(({ index, state }) =>
    attempt({
      runId,
      companyId: `c${index + 1}`,
      selectedAt,
      state: state ?? "succeeded",
      startedAt: state === "skipped" ? null : selectedAt,
      durationMs: state === "skipped" ? null : 100,
    }),
  );
}

describe("source baseline rotation reconstruction with non-zero cursor", () => {
  it("counts complete rotations when the frozen window starts mid-rotation and wraps inside a run", () => {
    const starts = [2, 4, 1, 3, 0, 2, 4, 1, 3, 0, 2, 4];
    const attempts: SourceFetchAttemptRecord[] = [];
    starts.forEach((start, index) => {
      attempts.push(
        ...runAttempts(`r${index + 1}`, index + 1, [{ index: start }, { index: (start + 1) % 5 }]),
      );
    });

    const coverage = buildRotationCoverage(attempts, catalogOf(5));

    expect(coverage.canonicalTaskCount).toBe(5);
    expect(coverage.completeRotationCount).toBe(4);
    expect(coverage.rotations[0].complete).toBe(false);
    expect(coverage.rotations.slice(1, 5).map((rotation) => rotation.complete)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(coverage.rotations[1].runIds).toEqual(["r2", "r3", "r4"]);
    expect(coverage.rotations[0].runIds).toEqual(["r1", "r2"]);
  });

  it("keeps a skipped mid-batch task in place without advancing the cursor past it", () => {
    const attempts: SourceFetchAttemptRecord[] = [
      ...runAttempts("r1", 1, [{ index: 0 }, { index: 1, state: "skipped" }, { index: 2 }]),
      ...runAttempts("r2", 2, [{ index: 1 }, { index: 2 }]),
    ];

    const coverage = buildRotationCoverage(attempts, catalogOf(4));
    const rotation = coverage.rotations[0];
    const task1 = rotation.perSource.find((row) => row.key === "c2:global");
    const task2 = rotation.perSource.find((row) => row.key === "c3:global");

    expect(rotation.runIds).toEqual(["r1", "r2"]);
    expect(task1).toMatchObject({ selectedCount: 2, startedCount: 1, skippedCount: 1 });
    expect(task2).toMatchObject({ selectedCount: 2, startedCount: 2 });
    expect(rotation.complete).toBe(false);
  });

  it("treats a single complete-batch run as covering a full rotation", () => {
    const attempts = runAttempts("r1", 1, [{ index: 0 }, { index: 1 }, { index: 2 }]);

    const coverage = buildRotationCoverage(attempts, catalogOf(3));

    expect(coverage.rotationCount).toBe(1);
    expect(coverage.rotations[0].complete).toBe(true);
    expect(coverage.completeRotationCount).toBe(1);
  });
});
