import {
  addAttemptToAccumulator,
  compareAttempts,
  emptyAccumulator,
  finishAccumulator,
  selectedAtMs,
  type AttemptEntry,
} from "./source-baseline-attempts";
import type { NewJobResolutionResult } from "./source-baseline-new-jobs";
import type {
  SourceBaselineAttemptTotals,
  SourceBaselineCatalogSource,
  SourceBaselineCohorts,
  SourceBaselineFirstSeenLatency,
  SourceBaselineLatencyBucket,
  SourceBaselineLastAttempt,
  SourceBaselinePostingFact,
  SourceBaselineSourceRow,
} from "./source-baseline-report-types";
import {
  sourceFetchAttemptTaskKey,
  type SourceFetchAttemptState,
} from "./cron/source-fetch-attempt-types";
import type { ATSType, JobMode } from "./types";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const LATENCY_BUCKET_DEFINITIONS: readonly { label: string; maxMs: number | null }[] = [
  { label: "<=1h", maxMs: HOUR_MS },
  { label: "<=24h", maxMs: DAY_MS },
  { label: "<=7d", maxMs: 7 * DAY_MS },
  { label: "<=30d", maxMs: 30 * DAY_MS },
  { label: ">30d", maxMs: null },
];

function countTrailingStreak(
  ordered: AttemptEntry[],
  matches: (state: SourceFetchAttemptState) => boolean,
): number {
  let streak = 0;
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    if (!matches(ordered[index].attempt.state)) break;
    streak += 1;
  }
  return streak;
}

function buildLastAttempt(
  ordered: AttemptEntry[],
  windowEndMs: number,
): SourceBaselineLastAttempt | null {
  const last = ordered[ordered.length - 1];
  if (!last) return null;
  const ageMs = Math.max(0, windowEndMs - selectedAtMs(last.attempt));
  return {
    runId: last.attempt.runId,
    selectedAt: new Date(selectedAtMs(last.attempt)).toISOString(),
    completedAt: last.attempt.completedAt,
    state: last.attempt.state,
    errorClass: last.attempt.errorClass,
    durationMs: last.attempt.durationMs,
    ageMsFromWindowEnd: ageMs,
    ageHoursFromWindowEnd: ageMs / HOUR_MS,
  };
}

interface CatalogTaskEntry {
  source: SourceBaselineCatalogSource;
  mode: JobMode;
}

function catalogTaskEntries(
  catalog: SourceBaselineCatalogSource[] | undefined,
): Map<string, CatalogTaskEntry> {
  const entries = new Map<string, CatalogTaskEntry>();
  for (const source of catalog ?? []) {
    if (!source.isActive) continue;
    if (source.pipelineLocal) {
      entries.set(sourceFetchAttemptTaskKey(source.companyId, "local"), {
        source,
        mode: "local",
      });
    }
    if (source.pipelineGlobal) {
      entries.set(sourceFetchAttemptTaskKey(source.companyId, "global"), {
        source,
        mode: "global",
      });
    }
  }
  return entries;
}

function groupAttemptEntriesByTask(entries: AttemptEntry[]): Map<string, AttemptEntry[]> {
  const grouped = new Map<string, AttemptEntry[]>();
  for (const entry of entries) {
    const key = sourceFetchAttemptTaskKey(entry.attempt.companyId, entry.attempt.mode);
    const current = grouped.get(key);
    if (current) current.push(entry);
    else grouped.set(key, [entry]);
  }
  return grouped;
}

function sourceCompanyId(
  key: string,
  last: AttemptEntry | undefined,
  catalogEntry: CatalogTaskEntry | undefined,
): string {
  if (last) return last.attempt.companyId;
  if (catalogEntry) return catalogEntry.source.companyId;
  return key.slice(0, Math.max(0, key.lastIndexOf(":")));
}

function sourceCompanyName(
  last: AttemptEntry | undefined,
  catalogEntry: CatalogTaskEntry | undefined,
): string {
  if (last) return last.attempt.companyName;
  if (catalogEntry) return catalogEntry.source.companyName;
  return "Unknown source";
}

function sourceAtsType(
  last: AttemptEntry | undefined,
  catalogEntry: CatalogTaskEntry | undefined,
): ATSType {
  if (last) return last.attempt.atsType;
  if (catalogEntry) return catalogEntry.source.atsType;
  return "greenhouse";
}

function sourceMode(
  key: string,
  last: AttemptEntry | undefined,
  catalogEntry: CatalogTaskEntry | undefined,
): JobMode {
  if (last) return last.attempt.mode;
  if (catalogEntry) return catalogEntry.mode;
  return key.endsWith(":local") ? "local" : "global";
}

function buildSourceRow(
  key: string,
  ordered: AttemptEntry[],
  catalogEntry: CatalogTaskEntry | undefined,
  windowEndMs: number,
): SourceBaselineSourceRow {
  const accumulator = emptyAccumulator();
  for (const entry of ordered) {
    addAttemptToAccumulator(accumulator, entry.attempt, entry.resolution);
  }
  const last = ordered[ordered.length - 1];
  return {
    key,
    companyId: sourceCompanyId(key, last, catalogEntry),
    companyName: sourceCompanyName(last, catalogEntry),
    atsType: sourceAtsType(last, catalogEntry),
    slug: last ? last.attempt.slug : (catalogEntry?.source.slug ?? ""),
    mode: sourceMode(key, last, catalogEntry),
    inCatalog: catalogEntry !== undefined,
    totals: finishAccumulator(accumulator),
    lastAttempt: buildLastAttempt(ordered, windowEndMs),
    emptyStreak: countTrailingStreak(ordered, (state) => state === "empty"),
    errorStreak: countTrailingStreak(
      ordered,
      (state) => state === "failed" || state === "persist-failed",
    ),
  };
}

export function buildSourceRows(
  entries: AttemptEntry[],
  catalog: SourceBaselineCatalogSource[] | undefined,
  windowEndMs: number,
): SourceBaselineSourceRow[] {
  const grouped = groupAttemptEntriesByTask(entries);
  const catalogEntries = catalogTaskEntries(catalog);
  const keys = new Set<string>([...grouped.keys(), ...catalogEntries.keys()]);
  return [...keys]
    .sort((left, right) => left.localeCompare(right))
    .map((key) => {
      const ordered = [...(grouped.get(key) ?? [])].sort((left, right) =>
        compareAttempts(left.attempt, right.attempt),
      );
      return buildSourceRow(key, ordered, catalogEntries.get(key), windowEndMs);
    });
}

function quantile(sortedSamples: number[], percentile: number): number | null {
  if (sortedSamples.length === 0) return null;
  if (sortedSamples.length === 1) return sortedSamples[0];
  const position = (sortedSamples.length - 1) * percentile;
  const lower = Math.floor(position);
  const upper = lower + 1;
  if (upper >= sortedSamples.length) return sortedSamples[lower];
  const weight = position - lower;
  return sortedSamples[lower] + (sortedSamples[upper] - sortedSamples[lower]) * weight;
}

function buildLatencyBuckets(samples: number[]): SourceBaselineLatencyBucket[] {
  const counts = LATENCY_BUCKET_DEFINITIONS.map(() => 0);
  for (const sample of samples) {
    const bucketIndex = LATENCY_BUCKET_DEFINITIONS.findIndex(
      (definition) => definition.maxMs === null || sample <= definition.maxMs,
    );
    if (bucketIndex >= 0) counts[bucketIndex] += 1;
  }
  return LATENCY_BUCKET_DEFINITIONS.map((definition, index) => ({
    label: definition.label,
    maxMs: definition.maxMs,
    count: counts[index],
  }));
}

function latencySampleMs(posting: SourceBaselinePostingFact): number | null {
  if (posting.dateUnknown) return null;
  const postedMs = posting.postedAt ? Date.parse(posting.postedAt) : Number.NaN;
  const firstSeenMs = posting.firstSeenAt ? Date.parse(posting.firstSeenAt) : Number.NaN;
  if (!Number.isFinite(postedMs) || !Number.isFinite(firstSeenMs)) return null;
  return Math.max(0, firstSeenMs - postedMs);
}

export function buildLatency(
  confirmedPostings: SourceBaselinePostingFact[],
  resolution: NewJobResolutionResult,
): SourceBaselineFirstSeenLatency {
  const samples: number[] = [];
  let excludedDateUnknownCount = 0;
  let excludedMissingProviderDateCount = 0;
  for (const posting of confirmedPostings) {
    const sample = latencySampleMs(posting);
    if (sample !== null) samples.push(sample);
    else if (posting.dateUnknown) excludedDateUnknownCount += 1;
    else excludedMissingProviderDateCount += 1;
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    sampleCount: sorted.length,
    excludedLegacyBasisCount: resolution.legacyBasisCount,
    excludedNullFirstSeenCount: resolution.nullFirstSeenCount,
    excludedMissingPostingCount: resolution.missingPostingCount,
    excludedDateUnknownCount,
    excludedMissingProviderDateCount,
    minMs: sorted.length > 0 ? sorted[0] : null,
    p25Ms: quantile(sorted, 0.25),
    medianMs: quantile(sorted, 0.5),
    p75Ms: quantile(sorted, 0.75),
    p90Ms: quantile(sorted, 0.9),
    maxMs: sorted.length > 0 ? sorted[sorted.length - 1] : null,
    averageMs: sorted.length > 0 ? sum / sorted.length : null,
    buckets: buildLatencyBuckets(samples),
  };
}

function emptyLastAttemptStateCounts(): Record<SourceFetchAttemptState | "none", number> {
  return {
    none: 0,
    selected: 0,
    skipped: 0,
    succeeded: 0,
    empty: 0,
    failed: 0,
    "persist-failed": 0,
  };
}

export function buildCohorts(
  sourceRows: SourceBaselineSourceRow[],
  totals: SourceBaselineAttemptTotals,
): SourceBaselineCohorts {
  const byLastAttemptState = emptyLastAttemptStateCounts();
  const emptyLastAttemptKeys: string[] = [];
  const errorLastAttemptKeys: string[] = [];
  const skippedLastAttemptKeys: string[] = [];
  const trailingEmptySourceKeys: string[] = [];
  const trailingErrorSourceKeys: string[] = [];

  for (const row of sourceRows) {
    const state = row.lastAttempt?.state ?? "none";
    byLastAttemptState[state] += 1;
    if (state === "empty") emptyLastAttemptKeys.push(row.key);
    if (state === "failed" || state === "persist-failed") errorLastAttemptKeys.push(row.key);
    if (state === "skipped") skippedLastAttemptKeys.push(row.key);
    if (row.emptyStreak > 0) trailingEmptySourceKeys.push(row.key);
    if (row.errorStreak > 0) trailingErrorSourceKeys.push(row.key);
  }

  const sortKeys = (keys: string[]) => keys.sort((a, b) => a.localeCompare(b));
  return {
    byLastAttemptState,
    emptyLastAttemptKeys: sortKeys(emptyLastAttemptKeys),
    errorLastAttemptKeys: sortKeys(errorLastAttemptKeys),
    skippedLastAttemptKeys: sortKeys(skippedLastAttemptKeys),
    trailingEmptySourceKeys: sortKeys(trailingEmptySourceKeys),
    trailingErrorSourceKeys: sortKeys(trailingErrorSourceKeys),
    emptyAttemptCount: totals.byState.empty,
    failedAttemptCount: totals.byState.failed,
    persistFailedAttemptCount: totals.byState["persist-failed"],
    skippedAttemptCount: totals.byState.skipped,
  };
}
