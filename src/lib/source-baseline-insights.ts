import type {
  SourceBaselineAttemptTotals,
  SourceBaselineCatalogSource,
  SourceBaselineCohorts,
  SourceBaselineFirstSeenLatency,
  SourceBaselineSourceRow,
} from "./source-baseline-report-types";
import { SOURCE_BASELINE_HISTORICAL_SNAPSHOT_CONTEXT } from "./source-baseline-report-types";
import type {
  SourceBaselineEvidenceGate,
  SourceBaselineNewSourceCohort,
  SourceBaselineRotationCoverage,
} from "./source-baseline-report-output-types";
import { canonicalCatalogTaskKeys } from "./source-baseline-rotation";
import type { SourceFetchAttemptRecord } from "./cron/source-fetch-attempt-types";

export interface SourceBaselineInsightsInput {
  attempts: SourceFetchAttemptRecord[];
  sourceRows: SourceBaselineSourceRow[];
  totals: SourceBaselineAttemptTotals;
  latency: SourceBaselineFirstSeenLatency;
  cohorts: SourceBaselineCohorts;
  rotationCoverage: SourceBaselineRotationCoverage;
  newSourceCohort: SourceBaselineNewSourceCohort;
  evidenceGate: SourceBaselineEvidenceGate;
  catalog?: SourceBaselineCatalogSource[];
}

function sampleKeys(keys: string[]): string {
  if (keys.length <= 5) return keys.join(", ");
  return `${keys.slice(0, 5).join(", ")} (+${keys.length - 5} more)`;
}

function gateInsights(evidenceGate: SourceBaselineEvidenceGate): string[] {
  if (evidenceGate.met) {
    return [
      `Evidence gate satisfied for the frozen window: ${evidenceGate.windowDays.toFixed(2)} days, ${evidenceGate.completeRotationCount} complete cursor rotations.`,
    ];
  }
  return [`Evidence gate unmet: ${evidenceGate.reasons.join(" ")}`];
}

function coverageSpanInsights(attempts: SourceFetchAttemptRecord[]): string[] {
  if (attempts.length === 0) return ["Frozen window contains no source_fetch_attempts rows."];
  const firstMs = Date.parse(attempts[0].selectedAt);
  const lastMs = Date.parse(attempts[attempts.length - 1].selectedAt);
  const runCount = new Set(attempts.map((attempt) => attempt.runId)).size;
  return [
    `Frozen window contains ${attempts.length} attempt rows across ${runCount} runs from ${new Date(firstMs).toISOString()} to ${new Date(lastMs).toISOString()}.`,
  ];
}

function reconciliationGaps(totals: SourceBaselineAttemptTotals): string[] {
  const reconciliation = totals.reconciliation;
  const gaps: string[] = [];
  if (reconciliation.requestAttemptsMinusInitialAndRetry !== 0) {
    gaps.push(
      `request_attempts minus (initial + retry) = ${reconciliation.requestAttemptsMinusInitialAndRetry}`,
    );
  }
  if (reconciliation.requestAttemptsMinusKindCounts !== 0) {
    gaps.push(
      `request_attempts minus (list + page + detail) = ${reconciliation.requestAttemptsMinusKindCounts}`,
    );
  }
  if (reconciliation.normalizedMinusPersistedMinusUpsertFailure !== 0) {
    gaps.push(
      `normalized minus persisted minus upsert failures = ${reconciliation.normalizedMinusPersistedMinusUpsertFailure}`,
    );
  }
  if (reconciliation.persistedMinusRecordedOutcomesForLineageEnabled !== 0) {
    gaps.push(
      `persisted minus recorded lineage outcomes = ${reconciliation.persistedMinusRecordedOutcomesForLineageEnabled}`,
    );
  }
  if (reconciliation.unpersistedIdCountMinusUpsertFailure !== 0) {
    gaps.push(
      `unpersisted id count minus upsert failures = ${reconciliation.unpersistedIdCountMinusUpsertFailure}`,
    );
  }
  return gaps;
}

function reconciliationInsights(totals: SourceBaselineAttemptTotals): string[] {
  const insights: string[] = [];
  const gaps = reconciliationGaps(totals);
  if (gaps.length > 0) insights.push(`Reconciliation differences: ${gaps.join("; ")}.`);
  else {
    insights.push(
      "Request counts (initial+retry, list+page+detail) and persistence outcomes reconcile across frozen attempts.",
    );
  }
  if (totals.partialPersistAttempts > 0) {
    insights.push(
      `${totals.partialPersistAttempts} attempt(s) partially persisted (${totals.reconciliation.unpersistedJobIdCount} unpersisted job id reference(s)); partial rows remain visible instead of being treated as clean successes.`,
    );
  }
  return insights;
}

function newCountExclusionInsights(totals: SourceBaselineAttemptTotals): string[] {
  const insights: string[] = [];
  if (totals.legacyExcludedNewJobIdCount > 0) {
    insights.push(
      `Excluded ${totals.legacyExcludedNewJobIdCount} legacy or null-first-seen new_job_id reference(s) from new counts.`,
    );
  }
  if (totals.unresolvedNewJobIdCount > 0) {
    insights.push(
      `Excluded ${totals.unresolvedNewJobIdCount} unresolved new_job_id reference(s) with no raw_jobs row in the frozen report input.`,
    );
  }
  if (totals.duplicateNewJobIdCount > 0) {
    insights.push(
      `Observed ${totals.duplicateNewJobIdCount} duplicate new_job_id reference(s); only first occurrence counts as new.`,
    );
  }
  return insights;
}

function latencyExclusionInsights(latency: SourceBaselineFirstSeenLatency): string[] {
  const exclusions: string[] = [];
  if (latency.excludedDateUnknownCount > 0) {
    exclusions.push(`date_unknown=${latency.excludedDateUnknownCount}`);
  }
  if (latency.excludedMissingProviderDateCount > 0) {
    exclusions.push(`missing provider date=${latency.excludedMissingProviderDateCount}`);
  }
  if (latency.excludedLegacyBasisCount > 0) {
    exclusions.push(`legacy basis=${latency.excludedLegacyBasisCount}`);
  }
  if (latency.excludedNullFirstSeenCount > 0) {
    exclusions.push(`null first_seen=${latency.excludedNullFirstSeenCount}`);
  }
  if (latency.excludedMissingPostingCount > 0) {
    exclusions.push(`missing posting=${latency.excludedMissingPostingCount}`);
  }
  if (exclusions.length === 0) return [];
  return [`First-seen latency exclusions: ${exclusions.join(", ")}.`];
}

function cohortInsights(cohorts: SourceBaselineCohorts): string[] {
  const parts: string[] = [];
  if (cohorts.emptyLastAttemptKeys.length > 0) {
    parts.push(`empty last attempt: ${sampleKeys(cohorts.emptyLastAttemptKeys)}`);
  }
  if (cohorts.errorLastAttemptKeys.length > 0) {
    parts.push(`error last attempt: ${sampleKeys(cohorts.errorLastAttemptKeys)}`);
  }
  return parts.length === 0 ? [] : [`Empty/error cohorts: ${parts.join("; ")}.`];
}

function catalogInsights(input: SourceBaselineInsightsInput): string[] {
  const catalog = input.catalog;
  if (!catalog) return [];
  const insights: string[] = [];
  const canonicalKeys = canonicalCatalogTaskKeys(catalog);
  const attemptedCatalogKeys = new Set(
    input.sourceRows
      .filter((row) => row.inCatalog && row.totals.attempts > 0)
      .map((row) => row.key),
  );
  const unattempted = canonicalKeys.filter((key) => !attemptedCatalogKeys.has(key));
  insights.push(
    `Catalog snapshot: ${catalog.length} companies, ${canonicalKeys.length} active pipeline tasks, ${attemptedCatalogKeys.size} attempted in window, ${unattempted.length} unattempted.`,
  );
  if (input.newSourceCohort.available && input.newSourceCohort.catalogCreatedInWindowCount > 0) {
    insights.push(
      `External catalog changes: ${input.newSourceCohort.catalogCreatedInWindowCount} catalog source(s) were created inside the frozen window (${sampleKeys(input.newSourceCohort.entries.map((entry) => entry.companyId))}).`,
    );
  }
  if (input.rotationCoverage.orphanTaskKeys.length > 0) {
    insights.push(
      `${input.rotationCoverage.orphanTaskKeys.length} attempted task(s) are absent from the current catalog snapshot (${sampleKeys(input.rotationCoverage.orphanTaskKeys)}), indicating catalog changes or deactivation amid the window.`,
    );
  }
  return insights;
}

export function buildInsights(input: SourceBaselineInsightsInput): string[] {
  return [
    ...gateInsights(input.evidenceGate),
    ...coverageSpanInsights(input.attempts),
    ...reconciliationInsights(input.totals),
    ...newCountExclusionInsights(input.totals),
    ...latencyExclusionInsights(input.latency),
    ...cohortInsights(input.cohorts),
    ...catalogInsights(input),
    SOURCE_BASELINE_HISTORICAL_SNAPSHOT_CONTEXT,
  ];
}
