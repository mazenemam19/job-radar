import { afterEach, describe, expect, it, vi } from "vitest";
import cohort41Json from "./fixtures/student-attribution/cohort-41.json";
import cohort485Json from "./fixtures/student-attribution/cohort-485.json";
import profileFixture from "./fixtures/student-attribution/profile-settings.json";
import { buildStudentAttributionReport } from "../student-attribution-report";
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

function sumRecord(record: Record<string, number>): number {
  return Object.values(record).reduce((sum, value) => sum + value, 0);
}

describe("student attribution report structure and frozen fixture", () => {
  it("builds a reproducible timestamped source/profile report from the frozen 485-row fixture", () => {
    const report = buildStudentAttributionReport({
      generatedAt: FROZEN_TIMESTAMP,
      snapshotAt: FROZEN_TIMESTAMP,
      profileLabel: "fixture-profile",
      settings,
      jobs: cohort485,
      targetCountryCode: "DE",
    });

    expect(report.generatedAt).toBe(FROZEN_TIMESTAMP);
    expect(report.snapshotAt).toBe(FROZEN_TIMESTAMP);
    expect(report.profile).toEqual({ label: "fixture-profile", targetCountryCode: "DE" });
    expect(report.stages.map((stage) => stage.key)).toEqual([
      "fetched",
      "effective_fresh",
      "resolved_de",
      "location_stage",
      "pre_gemini",
      "gemini",
      "scored_final",
    ]);
    expect(getStage(report, "fetched").count).toBe(485);
    expect(getStage(report, "effective_fresh").count).toBe(485);
    expect(getStage(report, "resolved_de").count).toBe(485);
    expect(getStage(report, "location_stage").count).toBe(485);
    expect(getStage(report, "pre_gemini").count).toBe(27);
    expect(getStage(report, "gemini")).toMatchObject({
      count: null,
      breakdowns: null,
      unknownReason: "gemini_not_evaluated_in_read_only_report",
    });
    expect(getStage(report, "scored_final")).toMatchObject({
      count: null,
      breakdowns: null,
      unknownReason: "gemini_not_evaluated_in_read_only_report",
    });

    const breakdown = getStage(report, "location_stage").breakdowns;
    if (!breakdown) throw new Error("Missing location-stage breakdowns");
    expect(breakdown.byCountry).toEqual({ DE: 485 });
    expect(breakdown.byStudentEvidence).toEqual({
      tagged_working_student: 97,
      other_employment_type: 291,
      missing_employment_types: 97,
    });
    expect(sumRecord(breakdown.byAtsType)).toBe(485);
    expect(sumRecord(breakdown.bySource)).toBe(485);
    expect(sumRecord(breakdown.byEmploymentTypes)).toBe(485);
    expect(sumRecord(breakdown.byStudentEvidence)).toBe(485);

    expect(report.attribution.locationStageCohort.sequentialFirstFailureCounts).toMatchObject({
      quick_required: 451,
      quick_skill: 4,
      exact_seniority: 0,
      meaningful_required: 3,
      passed: 27,
    });
    expect(report.attribution.workingStudentTaggedCohort.total).toBe(97);
    expect(report.attribution.workingStudentConfidentCohort.total).toBe(97);
    expect(breakdown.byWorkingStudentEvidence).toEqual({
      assistant_role_uncertain: 0,
      body_only_uncertain: 0,
      none: 3,
      provider_metadata_confirmed: 0,
      stored_tag_provider_presumed: 1,
      title_or_heading_confirmed: 481,
    });
    expect(sumRecord(breakdown.byWorkingStudentEvidence)).toBe(485);
    expect(report.evidenceProvenance).toEqual({
      studentEmploymentEvidence: "raw_jobs.employment_types",
      studentConfidenceEvidence: "employment-evidence.classifyStoredEmploymentEvidence",
    });

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("gemini_filter_prompt");
    expect(serialized).not.toContain("expert_skills");
    expect(serialized).not.toContain("required_keywords");
    expect(serialized).not.toContain("api_key");
    expect(serialized).not.toContain("user_id");
  });

  it("reproduces the frozen 41-row working-student cohort inside the report", () => {
    const report = buildStudentAttributionReport({
      generatedAt: FROZEN_TIMESTAMP,
      snapshotAt: FROZEN_TIMESTAMP,
      profileLabel: "fixture-profile",
      settings,
      jobs: cohort41,
    });

    expect(getStage(report, "pre_gemini").count).toBe(0);
    expect(report.attribution.workingStudentTaggedCohort.total).toBe(41);
    expect(report.attribution.workingStudentTaggedCohort.independentFailureCounts).toEqual({
      quick_required: 41,
      quick_skill: 39,
      exact_seniority: 0,
      title_exclusions: 11,
      meaningful_required: 41,
      blacklist: 0,
      meaningful_skills: 41,
      global_region: 0,
    });
    expect(
      report.attribution.workingStudentTaggedCohort.sequentialFirstFailureCounts,
    ).toMatchObject({
      quick_required: 41,
      passed: 0,
    });
  });

  it("uses the frozen snapshot timestamp and is unchanged by later live ingestion", () => {
    const report = buildStudentAttributionReport({
      generatedAt: FROZEN_TIMESTAMP,
      snapshotAt: FROZEN_TIMESTAMP,
      profileLabel: "fixture-profile",
      settings,
      jobs: cohort485,
    });
    const saved = JSON.stringify(report);

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
    const repeated = buildStudentAttributionReport({
      generatedAt: FROZEN_TIMESTAMP,
      snapshotAt: FROZEN_TIMESTAMP,
      profileLabel: "fixture-profile",
      settings,
      jobs: [...cohort485],
    });
    expect(JSON.stringify(repeated)).toBe(saved);
    expect(cohort485).toHaveLength(485);

    const ingestedJob: RawJob = {
      ...cohort485[0],
      id: "live-ingested-job",
      title: "React Working Student",
      description: "React and TypeScript role.",
    };
    const liveReport = buildStudentAttributionReport({
      generatedAt: "2026-12-30T00:00:00.000Z",
      snapshotAt: "2026-12-30T00:00:00.000Z",
      profileLabel: "fixture-profile",
      settings,
      jobs: [...cohort485, ingestedJob],
    });
    expect(getStage(liveReport, "fetched").count).toBe(486);
    expect(JSON.stringify(report)).toBe(saved);
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });
});
