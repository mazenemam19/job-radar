/**
 * Arbeitnow evaluation report tooling for the time/cohort-gated pilot.
 * Source basis and terms:
 * - https://www.arbeitnow.com/blog/job-board-api
 * - https://www.arbeitnow.com/terms
 * This module reads existing raw_jobs rows and cached Gemini review decisions
 * only; it never fetches Arbeitnow, never calls live Gemini, and never writes.
 */
import { isEffectiveFresh } from "./student-attribution-report";
import { buildAuditSection } from "./arbeitnow-evaluation-audit";
import { buildDistinctCounts, buildDuplicateSection } from "./arbeitnow-evaluation-duplicates";
import { buildEnumerationSummary, buildSlugSummary } from "./arbeitnow-evaluation-enumeration";
import { buildEvidenceMap, buildEvidenceSection } from "./arbeitnow-evaluation-evidence";
import {
  enabledModes,
  evaluateProfilePipeline,
  passesModeFilter,
} from "./arbeitnow-evaluation-gates";
import { buildRegionBreakdown } from "./arbeitnow-evaluation-regions";
import { buildDecisionSummary, buildFractions } from "./arbeitnow-evaluation-summary";
import {
  ARBEITNOW_ATS_TYPE,
  ARBEITNOW_EVALUATION_REPORT_VERSION,
  ARBEITNOW_OFFICIAL_REFERENCES,
  ARBEITNOW_SOURCE_NAME,
  type ArbeitnowEvaluationJob,
  type ArbeitnowEvaluationProfileInput,
  type ArbeitnowEvaluationReportInput,
  type ArbeitnowProfileEvaluation,
} from "./arbeitnow-evaluation-types";
import type { ArbeitnowEvaluationReport } from "./arbeitnow-evaluation-report-types";

const ZONED_TIMESTAMP_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/i;

function parseUtcTimestamp(value: string, label: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error(`Arbeitnow evaluation report requires a valid ${label}`);
  if (!ZONED_TIMESTAMP_PATTERN.test(value.trim())) {
    throw new Error(`Arbeitnow evaluation report requires an explicit UTC zone for ${label}`);
  }
  return ms;
}

function normalizeWindow(input: ArbeitnowEvaluationReportInput): {
  windowStart: string;
  windowEnd: string;
  windowStartMs: number;
  windowEndMs: number;
} {
  const windowStartMs = parseUtcTimestamp(input.windowStart, "windowStart");
  const windowEndMs = parseUtcTimestamp(input.windowEnd, "windowEnd");
  if (windowStartMs > windowEndMs) {
    throw new Error("Arbeitnow evaluation report requires windowStart <= windowEnd");
  }
  return {
    windowStart: new Date(windowStartMs).toISOString(),
    windowEnd: new Date(windowEndMs).toISOString(),
    windowStartMs,
    windowEndMs,
  };
}

function timestampInWindow(value: string, startMs: number, endMs: number): boolean {
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && ms >= startMs && ms <= endMs;
}

function filterWindowJobs(input: ArbeitnowEvaluationReportInput, startMs: number, endMs: number) {
  const jobs = input.jobs
    .filter(
      (job) =>
        job.ats_type === ARBEITNOW_ATS_TYPE && timestampInWindow(job.fetched_at, startMs, endMs),
    )
    .sort((left, right) => left.id.localeCompare(right.id));
  const comparisonJobs = (input.comparisonJobs ?? [])
    .filter(
      (job) =>
        job.atsType !== ARBEITNOW_ATS_TYPE && timestampInWindow(job.fetchedAt, startMs, endMs),
    )
    .sort((left, right) => left.id.localeCompare(right.id));
  return { jobs, comparisonJobs };
}

function buildEffectiveFreshSection(
  jobs: readonly ArbeitnowEvaluationJob[],
  settingsJobAgeDays: number,
) {
  const byDateBasis = { date_unknown: 0, posted_at: 0, fetched_at_fallback: 0 };
  for (const job of jobs) {
    if (job.date_unknown) byDateBasis.date_unknown++;
    else if (job.posted_at_missing === true) byDateBasis.fetched_at_fallback++;
    else byDateBasis.posted_at++;
  }
  return { settingsJobAgeDays, count: jobs.length, byDateBasis };
}

function buildAssumptions(): readonly string[] {
  return [
    "Frozen window membership is raw_jobs.ats_type='arbeitnow' with fetched_at inside [windowStart, windowEnd] inclusive; later ingestion after windowEnd is excluded.",
    "Effective freshness applies enabled pipeline modes (pipeline_local/pipeline_global), then date_unknown ? fetched_at : (posted_at ?? fetched_at) against windowEnd minus job_age_days.",
    "DB-side workplace, employment, source-country, and location gates mirror jr_get_filtered_raw_jobs_for_profile: unknown workplace, empty employment types, null source country, and unresolved country remain visible for review.",
    "Location gate uses the SQL predicate exact case-insensitive trimmed city equality (UK preferred code resolves to GB); city canonicalization/aliases are applied at ingestion and profile save, so stored postings/profiles with non-canonical spellings are not alias-matched by this report.",
    "Region and duplicate city identity use canonical city identity/aliases; unresolved country is never fabricated from source_country_code or aggregator flags.",
    "Employment evidence uses employment-evidence.classifyStoredEmploymentEvidence over raw_jobs.employment_types, title/headings, and body; title_explicit includes role headings.",
    "Gemini and scored stages use existing cached user_job_gemini_reviews decisions only where supplied; missing cached decisions leave gemini_cached/scored/displayed as null with an explicit unknownReason; live Gemini is never called.",
    "Scoring uses scoreJob(..., now=windowEnd), keeps total_score > 0, merges by canonical job URL, and displayed results apply the confirmed-location filter when the profile pins locations.",
    "Duplicate candidates use exact normalized company + normalized title + canonical city identity only, with date/URL inspection and preserved alternative links/employer-ATS provenance; no fuzzy merge or auto-delete occurs.",
    "Manual audit labels are optional, capped at 50 per source, and reported separately from automatic evidence; raw, student, and regional fractions use separate denominators.",
    "This report is read-only evaluation tooling; starting or closing the 2-4 week Arbeitnow cohort remains gated on A, D1, and E live and owner approval.",
  ];
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort((left, right) => left.localeCompare(right))
        .map((key) => [key, sortKeys(record[key])]),
    );
  }
  return value;
}

export function serializeArbeitnowEvaluationReport(report: ArbeitnowEvaluationReport): string {
  return JSON.stringify(sortKeys(report), null, 2);
}

function buildQueryMetadataForReport(
  input: ArbeitnowEvaluationReportInput,
  window: { windowStart: string; windowEnd: string },
  modes: readonly ("local" | "global")[],
) {
  return {
    ...input.query,
    filters: {
      ...input.query.filters,
      fetchedAtGte: window.windowStart,
      fetchedAtLte: window.windowEnd,
      modes: [...modes],
    },
    comparison: {
      ...input.query.comparison,
      filters: {
        ...input.query.comparison.filters,
        fetchedAtGte: window.windowStart,
        fetchedAtLte: window.windowEnd,
      },
      columns: [...input.query.comparison.columns],
      order: [...input.query.comparison.order],
    },
    columns: [...input.query.columns],
    order: [...input.query.order],
  };
}

function selectPrimaryProfile(
  profiles: readonly ArbeitnowEvaluationProfileInput[],
): ArbeitnowEvaluationProfileInput {
  const primary = profiles[0];
  if (!primary) throw new Error("Arbeitnow evaluation report requires at least one profile");
  return primary;
}

function findProfileEvaluation(
  evaluations: readonly ArbeitnowProfileEvaluation[],
  label: string,
): ArbeitnowProfileEvaluation {
  const evaluation = evaluations.find((item) => item.label === label);
  if (!evaluation) throw new Error(`Missing profile evaluation for ${label}`);
  return evaluation;
}

export function buildArbeitnowEvaluationReport(
  input: ArbeitnowEvaluationReportInput,
): ArbeitnowEvaluationReport {
  parseUtcTimestamp(input.generatedAt, "generatedAt");
  const window = normalizeWindow(input);
  const primaryInput = selectPrimaryProfile(input.profiles);
  const { jobs, comparisonJobs } = filterWindowJobs(
    input,
    window.windowStartMs,
    window.windowEndMs,
  );
  const evidenceMap = buildEvidenceMap(jobs);
  const pipelineResults = input.profiles.map((profile) =>
    evaluateProfilePipeline(
      profile.label,
      profile.settings,
      profile.gemini,
      jobs,
      evidenceMap,
      window.windowEndMs,
    ),
  );
  const profileEvaluations = pipelineResults.map((result) => result.profile);
  const primaryResult = pipelineResults[0];
  const primaryEvaluation = findProfileEvaluation(profileEvaluations, primaryInput.label);
  const effectiveFreshJobs = jobs
    .filter((job) => passesModeFilter(job, primaryInput.settings))
    .filter((job) => isEffectiveFresh(job, window.windowEndMs, primaryInput.settings.job_age_days));
  const evidence = buildEvidenceSection(jobs, evidenceMap);
  const regions = {
    fetched: buildRegionBreakdown(jobs),
    effectiveFresh: buildRegionBreakdown(effectiveFreshJobs),
  };
  const decision = buildDecisionSummary(
    primaryEvaluation,
    primaryResult.preGeminiJobs,
    evidenceMap,
  );
  const fractions = buildFractions({
    bases: {
      fetchedCount: jobs.length,
      effectiveFreshCount: effectiveFreshJobs.length,
      resolvedDeCount: regions.fetched.resolvedDe,
    },
    uniqueSlugs: buildSlugSummary(jobs).uniqueSlugs,
    regionalResolvedDe: regions.fetched.erlangenNuremberg.resolvedDeRegional,
    evidenceCounts: {
      titleExplicit: evidence.distinctions.titleExplicitStudentRoles,
      providerPresumed: evidence.distinctions.providerStoredTagPresumedStudentRoles,
      uncertainBody: evidence.distinctions.uncertainBodyStudentLabels,
      broadInternships:
        evidence.distinctions.broadInternshipsOrPartTimeWithoutConfidentStudentEvidence,
    },
    primaryProfile: primaryEvaluation,
  });

  return {
    reportVersion: ARBEITNOW_EVALUATION_REPORT_VERSION,
    source: {
      name: ARBEITNOW_SOURCE_NAME,
      atsType: ARBEITNOW_ATS_TYPE,
      officialApiReference: ARBEITNOW_OFFICIAL_REFERENCES.api,
      termsReference: ARBEITNOW_OFFICIAL_REFERENCES.terms,
      connectorModified: false,
      paginationModified: false,
      commercialTermsModified: false,
      notificationBehaviorModified: false,
    },
    generatedAt: new Date(Date.parse(input.generatedAt)).toISOString(),
    snapshotAt: window.windowEnd,
    frozenWindow: {
      windowStart: window.windowStart,
      windowEnd: window.windowEnd,
      timezone: "UTC",
      boundary: "inclusive",
      membershipField: "fetched_at",
      effectiveFreshAsOf: window.windowEnd,
    },
    readOnly: {
      readOnly: true,
      databaseWrites: 0,
      connectorFetches: 0,
      liveGeminiCalls: 0,
    },
    query: buildQueryMetadataForReport(input, window, enabledModes(primaryInput.settings)),
    assumptions: buildAssumptions(),
    slugs: buildSlugSummary(jobs),
    enumeration: buildEnumerationSummary(jobs, window.windowEndMs),
    effectiveFresh: buildEffectiveFreshSection(
      effectiveFreshJobs,
      primaryInput.settings.job_age_days,
    ),
    evidence,
    regions,
    profiles: profileEvaluations,
    distinctCounts: buildDistinctCounts(jobs),
    duplicates: buildDuplicateSection(jobs, comparisonJobs),
    audit: buildAuditSection(
      jobs,
      evidenceMap,
      new Set(effectiveFreshJobs.map((job) => job.id)),
      input.auditLabels,
    ),
    fractions,
    decisionSummary: decision,
    studentEvidenceProvenance: {
      studentEmploymentEvidence: "raw_jobs.employment_types",
      studentConfidenceEvidence: "employment-evidence.classifyStoredEmploymentEvidence",
    },
  };
}
