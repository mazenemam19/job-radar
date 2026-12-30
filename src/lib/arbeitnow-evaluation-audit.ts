import { normalizeCountryCode } from "./search-profile";
import { canonicalCityForJob } from "./arbeitnow-evaluation-regions";
import { extractArbeitnowSlug } from "./arbeitnow-evaluation-enumeration";
import {
  ARBEITNOW_AUDIT_LABELS,
  ARBEITNOW_AUDIT_SAMPLE_LIMIT,
  ARBEITNOW_SOURCE_NAME,
  type ArbeitnowAuditLabel,
  type ArbeitnowAuditLabelInput,
  type ArbeitnowJobEvidence,
} from "./arbeitnow-evaluation-types";
import type {
  ArbeitnowAuditManualCounts,
  ArbeitnowAuditSampleItem,
  ArbeitnowAuditSection,
} from "./arbeitnow-evaluation-report-types";
import type { RawJob } from "./types";

const LABEL_SET = new Set<string>(ARBEITNOW_AUDIT_LABELS);

function isAuditLabel(value: unknown): value is ArbeitnowAuditLabel {
  return typeof value === "string" && LABEL_SET.has(value);
}

function emptyLabelCounts(): Record<ArbeitnowAuditLabel, number> {
  return Object.fromEntries(ARBEITNOW_AUDIT_LABELS.map((label) => [label, 0])) as Record<
    ArbeitnowAuditLabel,
    number
  >;
}

function applyAuditLabels(
  jobs: readonly RawJob[],
  labels: readonly ArbeitnowAuditLabelInput[] | undefined,
): {
  provided: number;
  applied: Map<string, ArbeitnowAuditLabel>;
  truncated: boolean;
  ignored: number;
} {
  const provided = labels?.length ?? 0;
  const jobIds = new Set(jobs.map((job) => job.id));
  const applied = new Map<string, ArbeitnowAuditLabel>();
  const sorted = [...(labels ?? [])].sort((left, right) => left.jobId.localeCompare(right.jobId));
  let truncated = false;
  for (const label of sorted) {
    if (!isAuditLabel(label.label) || !jobIds.has(label.jobId)) continue;
    if (applied.size >= ARBEITNOW_AUDIT_SAMPLE_LIMIT) {
      truncated = true;
      continue;
    }
    applied.set(label.jobId, label.label);
  }
  return { provided, applied, truncated, ignored: provided - applied.size };
}

function orderSampleJobs(
  jobs: readonly RawJob[],
  labels: ReadonlyMap<string, ArbeitnowAuditLabel>,
): RawJob[] {
  const labeled = [...jobs]
    .filter((job) => labels.has(job.id))
    .sort((left, right) => left.id.localeCompare(right.id));
  const labeledIds = new Set(labeled.map((job) => job.id));
  const remaining = [...jobs]
    .filter((job) => !labeledIds.has(job.id))
    .sort((left, right) => {
      const fetched = Date.parse(right.fetched_at) - Date.parse(left.fetched_at);
      return fetched !== 0 ? fetched : left.id.localeCompare(right.id);
    });
  return [...labeled, ...remaining].slice(0, ARBEITNOW_AUDIT_SAMPLE_LIMIT);
}

function toSampleItem(
  job: RawJob,
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
  effectiveFreshJobIds: ReadonlySet<string>,
  manualLabel: ArbeitnowAuditLabel | null,
): ArbeitnowAuditSampleItem {
  const evidence = evidenceMap.get(job.id);
  return {
    jobId: job.id,
    slug: extractArbeitnowSlug(job),
    title: job.title,
    company: job.company,
    canonicalCity: canonicalCityForJob(job),
    countryCode: normalizeCountryCode(job.country_code),
    effectiveFresh: effectiveFreshJobIds.has(job.id),
    workingStudentEvidenceCategory: evidence?.category ?? "none",
    employmentTypes: Array.isArray(job.employment_types) ? [...job.employment_types].sort() : [],
    manualLabel,
  };
}

function summarizeManual(sample: readonly ArbeitnowAuditSampleItem[]): ArbeitnowAuditManualCounts {
  const countsByLabel = emptyLabelCounts();
  for (const item of sample) {
    if (item.manualLabel) countsByLabel[item.manualLabel]++;
  }
  const confirmedCount =
    countsByLabel.confirmed_student_title + countsByLabel.confirmed_student_provider;
  const uncertainCount = countsByLabel.uncertain_student_body + countsByLabel.needs_review;
  const broadCount = countsByLabel.broad_internship_part_time;
  const rejectedCount = countsByLabel.not_student;
  const labeledCount = Object.values(countsByLabel).reduce((sum, count) => sum + count, 0);
  const decided = confirmedCount + rejectedCount;
  return {
    labeledCount,
    confirmedCount,
    uncertainCount,
    broadCount,
    rejectedCount,
    precision: decided > 0 ? confirmedCount / decided : null,
    uncertainFraction: labeledCount > 0 ? uncertainCount / labeledCount : null,
    countsByLabel,
  };
}

export function buildAuditSection(
  jobs: readonly RawJob[],
  evidenceMap: ReadonlyMap<string, ArbeitnowJobEvidence>,
  effectiveFreshJobIds: ReadonlySet<string>,
  labels: readonly ArbeitnowAuditLabelInput[] | undefined,
): ArbeitnowAuditSection {
  const labelResult = applyAuditLabels(jobs, labels);
  const ordered = orderSampleJobs(jobs, labelResult.applied);
  const sample = ordered.map((job) =>
    toSampleItem(job, evidenceMap, effectiveFreshJobIds, labelResult.applied.get(job.id) ?? null),
  );
  return {
    source: ARBEITNOW_SOURCE_NAME,
    sampleLimit: ARBEITNOW_AUDIT_SAMPLE_LIMIT,
    totalEligible: jobs.length,
    sampleCount: sample.length,
    sampleTruncated: jobs.length > ARBEITNOW_AUDIT_SAMPLE_LIMIT,
    labelsProvided: labelResult.provided,
    labelsApplied: labelResult.applied.size,
    labelsIgnoredOutsideSampleOrInvalid: labelResult.ignored,
    labelsTruncated: labelResult.truncated,
    sample,
    manual: summarizeManual(sample),
  };
}
