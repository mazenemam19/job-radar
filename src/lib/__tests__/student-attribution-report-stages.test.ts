import { describe, expect, it, vi } from "vitest";
import cohort41Json from "./fixtures/student-attribution/cohort-41.json";
import cohort485Json from "./fixtures/student-attribution/cohort-485.json";
import profileFixture from "./fixtures/student-attribution/profile-settings.json";
import {
  buildStudentAttributionReport,
  getEffectiveTimestamp,
  isEffectiveFresh,
} from "../student-attribution-report";
import type { ReportStage, StudentAttributionReport } from "../student-attribution-report";
import type { RawJob, ResolvedSettings } from "../types";

const settings = profileFixture.settings as unknown as ResolvedSettings;
const cohort41 = cohort41Json as unknown as RawJob[];
const cohort485 = cohort485Json as unknown as RawJob[];
const FROZEN_TIMESTAMP = profileFixture.frozen_snapshot;

function getStage(report: StudentAttributionReport, key: string): ReportStage {
  const stage = report.stages.find((candidate) => candidate.key === key);
  if (!stage) throw new Error(`Missing report stage ${key}`);
  return stage;
}

function buildReport(
  jobs: RawJob[],
  overrides: Partial<Parameters<typeof buildStudentAttributionReport>[0]> = {},
) {
  return buildStudentAttributionReport({
    generatedAt: FROZEN_TIMESTAMP,
    snapshotAt: FROZEN_TIMESTAMP,
    profileLabel: "fixture-profile",
    settings,
    jobs,
    ...overrides,
  });
}

describe("student attribution report stage availability", () => {
  it("handles missing and unknown stage data explicitly", () => {
    const base = cohort485[cohort485.length - 1];
    const nullCountry: RawJob = {
      ...base,
      id: "null-country",
      country_code: null,
      country: "Unknown",
      city: null,
    };
    const oldJob: RawJob = {
      ...base,
      id: "old-job",
      posted_at: "2026-01-01T00:00:00.000Z",
      fetched_at: "2026-01-01T00:00:00.000Z",
      date_unknown: false,
    };
    const dateUnknown: RawJob = {
      ...base,
      id: "date-unknown",
      posted_at: "2020-01-01T00:00:00.000Z",
      fetched_at: "2026-12-28T00:00:00.000Z",
      date_unknown: true,
    };
    expect(getEffectiveTimestamp(dateUnknown)).toBe(dateUnknown.fetched_at);
    expect(isEffectiveFresh(oldJob, Date.parse(FROZEN_TIMESTAMP), 7)).toBe(false);

    const report = buildReport([base, nullCountry, oldJob, dateUnknown]);
    expect(getStage(report, "fetched").count).toBe(4);
    expect(getStage(report, "effective_fresh").count).toBe(3);
    expect(getStage(report, "resolved_de").count).toBe(2);
    expect(getStage(report, "location_stage").count).toBe(2);
    expect(getStage(report, "pre_gemini").count).toBe(2);
  });

  it("computes Gemini and scored-final stages only from supplied decisions", () => {
    const passJobs = cohort485.slice(-7);
    const allPass = Object.fromEntries(
      passJobs.map((job) => [job.id, { pass: true, reviewed: true, reason: "fixture pass" }]),
    );
    const report = buildReport(passJobs, { gemini: { decisions: allPass } });
    expect(getStage(report, "pre_gemini").count).toBe(7);
    expect(getStage(report, "gemini").count).toBe(7);
    expect(getStage(report, "scored_final").count).toBe(7);
    expect(getStage(report, "scored_final").deltaFromPrevious).toBe(0);

    const partial = { ...allPass };
    delete partial[passJobs[0].id];
    const missing = buildReport(passJobs, { gemini: { decisions: partial } });
    expect(getStage(missing, "gemini")).toMatchObject({
      count: null,
      unknownReason: "missing_gemini_decisions:1",
    });
    expect(getStage(missing, "scored_final").count).toBeNull();

    const notEvaluated = buildReport(passJobs, {
      gemini: { evaluated: false, decisions: allPass },
    });
    expect(getStage(notEvaluated, "gemini").count).toBeNull();
  });

  it("does not call the network while building a report", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
    buildReport(cohort41);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
