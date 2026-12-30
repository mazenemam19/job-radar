import type { AttemptEntry } from "./source-baseline-attempts";
import type { AttemptNewResolution } from "./source-baseline-new-jobs";
import type {
  SourceBaselineCatalogSource,
} from "./source-baseline-report-types";
import {
  SOURCE_BASELINE_REQUIRED_COMPLETE_ROTATIONS,
  SOURCE_BASELINE_REQUIRED_WINDOW_DAYS,
} from "./source-baseline-report-types";
import type {
  SourceBaselineBackgroundModeBreakdown,
  SourceBaselineBackgroundRelevantDiscoveries,
  SourceBaselineBackgroundSourceBreakdown,
  SourceBaselineEvidenceGate,
  SourceBaselineNewSourceCohort,
  SourceBaselineNewSourceEntry,
  SourceBaselineRotationCoverage,
} from "./source-baseline-report-output-types";
import type { NormalizedSourceBaselineWindow } from "./source-baseline-window";
import { sourceFetchAttemptTaskKey } from "./cron/source-fetch-attempt-types";
import type { JobMode } from "./types";

const NEW_SOURCE_DEFINITION =
  "New-source cohort uses the current catalog snapshot: catalog rows whose created_at falls inside the frozen UTC window, joined to frozen-window attempts and confirmed observed-new counts. It is context for external catalog changes, not causal evidence.";

function isCreatedInWindow(source: SourceBaselineCatalogSource, window: NormalizedSourceBaselineWindow): boolean {
  const createdMs = Date.parse(source.createdAt);
  return (
    Number.isFinite(createdMs) && createdMs >= window.startMs && createdMs <= window.endMs
  );
}

function emptyNewSourceEntry(source: SourceBaselineCatalogSource): SourceBaselineNewSourceEntry {
  return {
    companyId: source.companyId,
    companyName: source.companyName,
    atsType: source.atsType,
    slug: source.slug,
    createdAt: new Date(Date.parse(source.createdAt)).toISOString(),
    modes: [],
    attemptCount: 0,
    requestAttempts: 0,
    confirmedNewCount: 0,
    confirmedNewDeCount: 0,
    confirmedNewStudentCount: 0,
    confirmedNewDeStudentCount: 0,
  };
}

function addEntryToNewSource(
  row: SourceBaselineNewSourceEntry,
  entry: AttemptEntry,
): void {
  if (!row.modes.includes(entry.attempt.mode)) {
    row.modes.push(entry.attempt.mode);
    row.modes.sort();
  }
  row.attemptCount += 1;
  row.requestAttempts += entry.attempt.requestAttempts;
  row.confirmedNewCount += entry.resolution.confirmedCount;
  row.confirmedNewDeCount += entry.resolution.confirmedDeCount;
  row.confirmedNewStudentCount += entry.resolution.confirmedStudentCount;
  row.confirmedNewDeStudentCount += entry.resolution.confirmedDeStudentCount;
}

export function buildNewSourceCohort(
  catalog: SourceBaselineCatalogSource[] | undefined,
  entries: AttemptEntry[],
  window: NormalizedSourceBaselineWindow,
): SourceBaselineNewSourceCohort {
  if (!catalog) {
    return {
      available: false,
      reason: "Catalog snapshot not provided; new-source cohort is unavailable.",
      definition: NEW_SOURCE_DEFINITION,
      catalogCreatedInWindowCount: 0,
      entries: [],
    };
  }
  const newSources = catalog
    .filter((source) => isCreatedInWindow(source, window))
    .sort((left, right) => left.companyId.localeCompare(right.companyId));
  const byCompany = new Map<string, SourceBaselineNewSourceEntry>();
  for (const source of newSources) byCompany.set(source.companyId, emptyNewSourceEntry(source));
  for (const entry of entries) {
    const row = byCompany.get(entry.attempt.companyId);
    if (row) addEntryToNewSource(row, entry);
  }
  return {
    available: true,
    reason: null,
    definition: NEW_SOURCE_DEFINITION,
    catalogCreatedInWindowCount: newSources.length,
    entries: [...byCompany.values()].sort((left, right) =>
      left.companyId.localeCompare(right.companyId),
    ),
  };
}

function emptyFacetBreakdown(): SourceBaselineBackgroundModeBreakdown {
  return { confirmedNewCount: 0, deCount: 0, studentCount: 0, deStudentCount: 0 };
}

function addFacets(
  breakdown: SourceBaselineBackgroundModeBreakdown,
  resolution: AttemptNewResolution,
): void {
  breakdown.confirmedNewCount += resolution.confirmedCount;
  breakdown.deCount += resolution.confirmedDeCount;
  breakdown.studentCount += resolution.confirmedStudentCount;
  breakdown.deStudentCount += resolution.confirmedDeStudentCount;
}

function mergeBackgroundSource(
  map: Map<string, SourceBaselineBackgroundSourceBreakdown>,
  key: string,
  companyId: string,
  mode: JobMode,
  resolution: AttemptNewResolution,
): void {
  const existing =
    map.get(key) ??
    ({
      key,
      companyId,
      mode,
      ...emptyFacetBreakdown(),
    } satisfies SourceBaselineBackgroundSourceBreakdown);
  addFacets(existing, resolution);
  map.set(key, existing);
}

export function buildBackgroundRelevantDiscoveries(
  entries: AttemptEntry[],
): SourceBaselineBackgroundRelevantDiscoveries {
  const byMode: Record<JobMode, SourceBaselineBackgroundModeBreakdown> = {
    local: emptyFacetBreakdown(),
    global: emptyFacetBreakdown(),
  };
  const bySource = new Map<string, SourceBaselineBackgroundSourceBreakdown>();
  for (const entry of entries) {
    addFacets(byMode[entry.attempt.mode], entry.resolution);
    const key = sourceFetchAttemptTaskKey(entry.attempt.companyId, entry.attempt.mode);
    mergeBackgroundSource(bySource, key, entry.attempt.companyId, entry.attempt.mode, entry.resolution);
  }
  const confirmedNewCount = byMode.local.confirmedNewCount + byMode.global.confirmedNewCount;
  const deCount = byMode.local.deCount + byMode.global.deCount;
  const studentCount = byMode.local.studentCount + byMode.global.studentCount;
  const deStudentCount = byMode.local.deStudentCount + byMode.global.deStudentCount;
  return {
    definition:
      "Observed-new postings from frozen-window attempts grouped by pipeline mode and DE/student facets using stored raw_jobs fields only; no Gemini review or per-user relevance filtering is applied. outsideDeStudentCount is general inventory outside the DE-student focus.",
    confirmedNewCount,
    deCount,
    studentCount,
    deStudentCount,
    outsideDeStudentCount: confirmedNewCount - deStudentCount,
    byMode,
    bySource: [...bySource.values()].sort((left, right) => left.key.localeCompare(right.key)),
  };
}

export function buildEvidenceGate(
  window: NormalizedSourceBaselineWindow,
  attemptCountInWindow: number,
  rotationCoverage: SourceBaselineRotationCoverage,
): SourceBaselineEvidenceGate {
  const windowSatisfied = window.durationDays >= SOURCE_BASELINE_REQUIRED_WINDOW_DAYS;
  const rotationsSatisfied =
    rotationCoverage.available &&
    rotationCoverage.completeRotationCount >= SOURCE_BASELINE_REQUIRED_COMPLETE_ROTATIONS;
  const reasons: string[] = [];
  if (attemptCountInWindow === 0) {
    reasons.push("No source_fetch_attempts rows fall inside the frozen window.");
  }
  if (!windowSatisfied) {
    reasons.push(
      `Frozen window covers ${window.durationDays.toFixed(2)} days; ${SOURCE_BASELINE_REQUIRED_WINDOW_DAYS} days are required.`,
    );
  }
  if (!rotationCoverage.available) {
    reasons.push(
      `Cursor rotation coverage is unavailable: ${rotationCoverage.reason ?? "unknown reason"}`,
    );
  } else if (!rotationsSatisfied) {
    reasons.push(
      `Complete cursor rotations ${rotationCoverage.completeRotationCount}; ${SOURCE_BASELINE_REQUIRED_COMPLETE_ROTATIONS} are required.`,
    );
  }
  return {
    requiredWindowDays: SOURCE_BASELINE_REQUIRED_WINDOW_DAYS,
    requiredCompleteRotations: SOURCE_BASELINE_REQUIRED_COMPLETE_ROTATIONS,
    attemptCountInWindow,
    windowDays: window.durationDays,
    completeRotationCount: rotationCoverage.completeRotationCount,
    windowSatisfied,
    rotationsSatisfied,
    met: attemptCountInWindow > 0 && windowSatisfied && rotationsSatisfied,
    reasons,
  };
}
