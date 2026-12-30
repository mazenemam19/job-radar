import { buildArbeitnowEvaluationReport } from "../../../arbeitnow-evaluation-report";
import type {
  ArbeitnowEvaluationReportInput,
  ArbeitnowEvaluationProfileInput,
} from "../../../arbeitnow-evaluation-types";
import type { ArbeitnowEvaluationReport } from "../../../arbeitnow-evaluation-report-types";
import {
  FIXTURE_GENERATED_AT,
  FIXTURE_WINDOW_END,
  FIXTURE_WINDOW_START,
  fixtureAuditLabels,
  fixtureComparisonJobs,
  fixtureJobs,
  fixtureSettings,
} from "./fixture";
import { fixtureQueryMetadata } from "./fixture-query";

export const fixtureProfile: ArbeitnowEvaluationProfileInput = {
  label: "germany_pilot_defaults",
  settings: fixtureSettings,
};

export function buildFixtureReport(
  overrides: Partial<ArbeitnowEvaluationReportInput> = {},
): ArbeitnowEvaluationReport {
  return buildArbeitnowEvaluationReport({
    generatedAt: FIXTURE_GENERATED_AT,
    windowStart: FIXTURE_WINDOW_START,
    windowEnd: FIXTURE_WINDOW_END,
    profiles: [fixtureProfile],
    jobs: fixtureJobs,
    comparisonJobs: fixtureComparisonJobs,
    auditLabels: fixtureAuditLabels,
    query: fixtureQueryMetadata,
    ...overrides,
  });
}
