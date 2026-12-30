import { MATCH_GATE_ORDER } from "./student-attribution-types";
import { evaluateJobAttribution } from "./student-attribution";
import type {
  AttributionOptions,
  CohortAttributionSummary,
  JobAttribution,
  MatchGateId,
  SequentialOutcome,
} from "./student-attribution-types";
import type { RawJob, ResolvedSettings } from "./types";

function emptyGateCounts(): Record<MatchGateId, number> {
  return Object.fromEntries(MATCH_GATE_ORDER.map((gate) => [gate, 0])) as Record<
    MatchGateId,
    number
  >;
}

function emptySequentialCounts(): Record<SequentialOutcome, number> {
  return {
    ...emptyGateCounts(),
    passed: 0,
  };
}

export function summarizeAttributionCohort(
  attributions: JobAttribution[],
): CohortAttributionSummary {
  const independentFailureCounts = emptyGateCounts();
  const independentApplicableCounts = emptyGateCounts();
  const sequentialFirstFailureCounts = emptySequentialCounts();

  for (const attribution of attributions) {
    for (const gate of MATCH_GATE_ORDER) {
      if (attribution.gates[gate].applicable) independentApplicableCounts[gate]++;
      if (attribution.independentFailures[gate]) independentFailureCounts[gate]++;
    }
    sequentialFirstFailureCounts[attribution.firstFailure ?? "passed"]++;
  }

  const independentFailureTotal = MATCH_GATE_ORDER.reduce(
    (sum, gate) => sum + independentFailureCounts[gate],
    0,
  );
  const sequentialFailureTotal = attributions.length - sequentialFirstFailureCounts.passed;

  return {
    total: attributions.length,
    independentFailureCounts,
    independentApplicableCounts,
    independentFailureTotal,
    sequentialFirstFailureCounts,
    sequentialFailureTotal,
    sequentialReconcilesTotal:
      sequentialFailureTotal + sequentialFirstFailureCounts.passed === attributions.length,
  };
}

export function evaluateCohortAttribution(
  jobs: RawJob[],
  settings: ResolvedSettings,
  options: AttributionOptions = {},
): CohortAttributionSummary {
  return summarizeAttributionCohort(
    jobs.map((job) => evaluateJobAttribution(job, settings, options)),
  );
}
