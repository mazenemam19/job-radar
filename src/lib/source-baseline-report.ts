import { createHash } from "node:crypto";
import {
  addAttemptToAccumulator,
  compareAttempts,
  emptyAccumulator,
  finishAccumulator,
  selectedAtMs,
  type AttemptEntry,
} from "./source-baseline-attempts";
import { postingCompare, resolveNewJobs } from "./source-baseline-new-jobs";
import { buildCohorts, buildLatency, buildSourceRows } from "./source-baseline-source-metrics";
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

function canonicalPostingForDigest(posting: SourceBaselinePostingFact | undefined) {
  if (!posting) return null;
  return {
    jobId: posting.jobId,
    postedAt: posting.postedAt,
    firstSeenAt: posting.firstSeenAt,
    firstSeenBasis: posting.firstSeenBasis,
    dateUnknown: posting.dateUnknown,
    countryCode: posting.countryCode,
    employmentTypes: [...posting.employmentTypes].sort(),
    title: posting.title,
    description: posting.description,
  };
}

function canonicalCatalogForDigest(catalog: SourceBaselineReportInput["catalog"]) {
  return [...(catalog ?? [])]
    .map((source) => ({
      companyId: source.companyId,
      companyName: source.companyName,
      atsType: source.atsType,
      slug: source.slug,
      createdAt: source.createdAt,
      pipelineLocal: source.pipelineLocal,
      pipelineGlobal: source.pipelineGlobal,
      isActive: source.isActive,
    }))
    .sort((left, right) => {
      const leftKey = JSON.stringify(left);
      const rightKey = JSON.stringify(right);
      return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
    });
}

function computeInputsDigest(
  inWindowAttempts: SourceBaselineReportInput["attempts"],
  postings: Map<string, SourceBaselinePostingFact>,
  catalog: SourceBaselineReportInput["catalog"],
): string {
  const referencedPostingIds = Array.from(
    new Set(inWindowAttempts.flatMap((attempt) => attempt.newJobIds)),
  ).sort();
  const payload = {
    attempts: inWindowAttempts,
    postings: referencedPostingIds.map((jobId) => canonicalPostingForDigest(postings.get(jobId))),
    catalog: canonicalCatalogForDigest(catalog),
  };
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return `sha256:${digest}`;
}

function snapshotMetadata(
  inWindowAttempts: SourceBaselineReportInput["attempts"],
  postings: Map<string, SourceBaselinePostingFact>,
  catalog: SourceBaselineReportInput["catalog"],
) {
  return {
    inputsDigest: computeInputsDigest(inWindowAttempts, postings, catalog),
    digestScope:
      "in-window source_fetch_attempts rows, referenced raw_jobs posting facts, and current ats_companies catalog snapshot",
    immutableFields: [
      "source_fetch_attempts.*",
      "raw_jobs.first_seen_at",
      "raw_jobs.first_seen_basis",
    ],
    mutableFields: [
      "raw_jobs.title",
      "raw_jobs.description",
      "raw_jobs.posted_at",
      "raw_jobs.country_code",
      "raw_jobs.employment_types",
      "ats_companies current snapshot",
    ],
    reproducibilityNote:
      "Attempt facts and first-seen lineage columns are frozen per window; posting facets, first-seen latency, and catalog coverage are recomputed from live raw_jobs/ats_companies reads, so later ingestion can change those values. Compare snapshot.inputsDigest between runs to detect input drift.",
  };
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
    snapshot: snapshotMetadata(inWindowAttempts, postings, input.catalog),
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
