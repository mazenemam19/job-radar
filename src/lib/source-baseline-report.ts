import {
  addAttemptToAccumulator,
  compareAttempts,
  emptyAccumulator,
  finishAccumulator,
  selectedAtMs,
  type AttemptEntry,
} from "./source-baseline-attempts";
import { postingCompare, resolveNewJobs } from "./source-baseline-new-jobs";
import {
  buildCohorts,
  buildLatency,
  buildSourceRows,
} from "./source-baseline-source-metrics";
import { buildRotationCoverage } from "./source-baseline-rotation";
import {
  buildBackgroundRelevantDiscoveries,
  buildEvidenceGate,
  buildNewSourceCohort,
} from "./source-baseline-cohorts";
import { buildInsights } from "./source-baseline-insights";
import {
  buildSourceBaselineQueryMetadata,
  normalizeSourceBaselineWindow,
} from "./source-baseline-window";
import {
  SOURCE_BASELINE_FACET_DEFINITION,
  SOURCE_BASELINE_HISTORICAL_SNAPSHOT_CONTEXT,
  SOURCE_BASELINE_LEGACY_EXCLUSION_DEFINITION,
  SOURCE_BASELINE_OUTPUT_VERSION,
  SOURCE_BASELINE_REPORT_VERSION,
  SOURCE_BASELINE_ROTATION_DEFINITION,
  type SourceBaselinePostingFact,
  type SourceBaselineReportInput,
} from "./source-baseline-report-types";
import type { SourceBaselineReport } from "./source-baseline-report-output-types";

function inFrozenWindow(
  attempt: SourceBaselineReportInput["attempts"][number],
  startMs: number,
  endMs: number,
): boolean {
  const ms = selectedAtMs(attempt);
  return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
}

function postingMap(
  postings: SourceBaselinePostingFact[] | undefined,
): Map<string, SourceBaselinePostingFact> {
  const map = new Map<string, SourceBaselinePostingFact>();
  for (const posting of [...(postings ?? [])].sort(postingCompare)) {
    map.set(posting.jobId, posting);
  }
  return map;
}

function sumEntries(entries: AttemptEntry[]) {
  const accumulator = emptyAccumulator();
  for (const entry of entries) {
    addAttemptToAccumulator(accumulator, entry.attempt, entry.resolution);
  }
  return finishAccumulator(accumulator);
}

export function buildSourceBaselineReport(input: SourceBaselineReportInput): SourceBaselineReport {
  const window = normalizeSourceBaselineWindow(input.windowStart, input.windowEnd);
  const generatedAt = input.generatedAt ?? window.end;
  if (!Number.isFinite(Date.parse(generatedAt))) {
    throw new Error("Source baseline report requires a valid generatedAt timestamp");
  }

  const inWindowAttempts = input.attempts
    .filter((attempt) => inFrozenWindow(attempt, window.startMs, window.endMs))
    .sort(compareAttempts);
  const postings = postingMap(input.postings);
  const resolution = resolveNewJobs(inWindowAttempts, postings);
  const entries: AttemptEntry[] = inWindowAttempts.map((attempt, index) => ({
    attempt,
    resolution: resolution.perAttempt[index],
  }));
  const totals = sumEntries(entries);
  const sourceRows = buildSourceRows(entries, input.catalog, window.endMs);
  const latency = buildLatency(resolution.confirmedPostings, resolution);
  const cohorts = buildCohorts(sourceRows, totals);
  const rotationCoverage = buildRotationCoverage(inWindowAttempts, input.catalog);
  const newSourceCohort = buildNewSourceCohort(input.catalog, entries, window);
  const backgroundRelevantDiscoveries = buildBackgroundRelevantDiscoveries(entries);
  const evidenceGate = buildEvidenceGate(window, inWindowAttempts.length, rotationCoverage);
  const insights = buildInsights({
    attempts: inWindowAttempts,
    sourceRows,
    totals,
    latency,
    cohorts,
    rotationCoverage,
    newSourceCohort,
    evidenceGate,
    catalog: input.catalog,
  });

  return {
    reportVersion: SOURCE_BASELINE_REPORT_VERSION,
    outputVersion: SOURCE_BASELINE_OUTPUT_VERSION,
    generatedAt: new Date(Date.parse(generatedAt)).toISOString(),
    readOnly: true,
    window: {
      start: window.start,
      end: window.end,
      durationMs: window.durationMs,
      durationDays: window.durationDays,
      utcNormalized: true,
    },
    definitions: {
      legacyExclusion: SOURCE_BASELINE_LEGACY_EXCLUSION_DEFINITION,
      rotationSemantics: SOURCE_BASELINE_ROTATION_DEFINITION,
      facets: SOURCE_BASELINE_FACET_DEFINITION,
      historicalSnapshotContext: SOURCE_BASELINE_HISTORICAL_SNAPSHOT_CONTEXT,
    },
    queries: buildSourceBaselineQueryMetadata(window.start, window.end),
    totals,
    sources: sourceRows,
    firstSeenLatency: latency,
    cohorts,
    rotationCoverage,
    newSourceCohort,
    backgroundRelevantDiscoveries,
    evidenceGate,
    insights,
  };
}
