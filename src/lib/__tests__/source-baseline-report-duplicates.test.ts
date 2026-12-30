import { describe, expect, it } from "vitest";
import { buildSourceBaselineReport } from "../source-baseline-report";
import {
  attempt,
  fixtureCatalog,
  posting,
  WINDOW_END,
  WINDOW_START,
} from "./source-baseline-fixtures-base";

describe("source baseline duplicate new posting resolution", () => {
  it("counts a duplicate new posting once at its first occurrence", () => {
    const report = buildSourceBaselineReport({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      generatedAt: WINDOW_END,
      attempts: [
        attempt({
          runId: "r1",
          companyId: "c1",
          selectedAt: "2026-12-01T10:00:00.000Z",
          newCount: 1,
          newJobIds: ["job-dup"],
          persistedCount: 1,
        }),
        attempt({
          runId: "r2",
          companyId: "c2",
          selectedAt: "2026-12-02T10:00:00.000Z",
          newCount: 1,
          newJobIds: ["job-dup"],
          persistedCount: 1,
        }),
      ],
      postings: [
        posting({
          jobId: "job-dup",
          postedAt: "2026-12-01T09:00:00.000Z",
          firstSeenAt: "2026-12-01T10:00:00.000Z",
          countryCode: "DE",
        }),
      ],
      catalog: fixtureCatalog(),
    });
    expect(report.totals.recordedNewCount).toBe(2);
    expect(report.totals.confirmedNewCount).toBe(1);
    expect(report.totals.duplicateNewJobIdCount).toBe(1);
    expect(report.totals.confirmedNewDeCount).toBe(1);
  });
});
