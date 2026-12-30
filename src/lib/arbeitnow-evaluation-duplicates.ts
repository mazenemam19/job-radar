import { cityIdentityKey } from "./city-normalization";
import { canonicalCityForJob } from "./arbeitnow-evaluation-regions";
import type { ArbeitnowComparisonJob } from "./arbeitnow-evaluation-types";
import type {
  ArbeitnowDistinctCounts,
  ArbeitnowDuplicateCandidateGroup,
  ArbeitnowDuplicateJob,
  ArbeitnowDuplicateSection,
} from "./arbeitnow-evaluation-report-types";
import type { RawJob } from "./types";

const NON_EMPLOYER_ATS_TYPES = new Set([
  "arbeitnow",
  "remotive",
  "remoteok",
  "himalayas",
  "weworkremotely",
  "workingnomads",
  "fau",
]);

interface ExactKeyParts {
  normalizedCompany: string;
  normalizedTitle: string;
  canonicalCity: string;
  cityKey: string;
  exactKey: string;
}

function normalizeExactText(value: string): string {
  return value
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ı/g, "i")
    .replace(/ł/g, "l")
    .replace(/ø/g, "o")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildExactKeyParts(job: {
  company: string;
  title: string;
  city?: string | null;
}): ExactKeyParts | null {
  const normalizedCompany = normalizeExactText(job.company ?? "");
  const normalizedTitle = normalizeExactText(job.title ?? "");
  const canonicalCity = canonicalCityForJob(job);
  const cityKey = canonicalCity ? cityIdentityKey(canonicalCity) : "";
  if (!normalizedCompany || !normalizedTitle || !cityKey) return null;
  return {
    normalizedCompany,
    normalizedTitle,
    canonicalCity,
    cityKey,
    exactKey: `${normalizedCompany}||${normalizedTitle}||${cityKey}`,
  };
}

interface DistinctAccumulator {
  companies: Set<string>;
  titles: Set<string>;
  pairs: Set<string>;
  exactKeys: Set<string>;
  exactKeyEligibleRows: number;
  missingCompanyRows: number;
  missingTitleRows: number;
  missingCityRows: number;
}

function addDistinctIdentity(
  acc: DistinctAccumulator,
  job: Pick<RawJob, "company" | "title" | "city">,
): void {
  const normalizedCompany = normalizeExactText(job.company ?? "");
  const normalizedTitle = normalizeExactText(job.title ?? "");
  if (!normalizedCompany) acc.missingCompanyRows++;
  if (!normalizedTitle) acc.missingTitleRows++;
  if (!canonicalCityForJob(job)) acc.missingCityRows++;
  if (normalizedCompany) acc.companies.add(normalizedCompany);
  if (normalizedTitle) acc.titles.add(normalizedTitle);
  if (normalizedCompany && normalizedTitle) {
    acc.pairs.add(`${normalizedCompany}||${normalizedTitle}`);
  }
}

function addExactKey(
  acc: DistinctAccumulator,
  job: Pick<RawJob, "company" | "title" | "city">,
): void {
  const parts = buildExactKeyParts(job);
  if (!parts) return;
  acc.exactKeyEligibleRows++;
  acc.exactKeys.add(parts.exactKey);
}

function addDistinctJob(
  acc: DistinctAccumulator,
  job: Pick<RawJob, "company" | "title" | "city">,
): void {
  addDistinctIdentity(acc, job);
  addExactKey(acc, job);
}

export function buildDistinctCounts(
  jobs: readonly Pick<RawJob, "company" | "title" | "city">[],
): ArbeitnowDistinctCounts {
  const acc: DistinctAccumulator = {
    companies: new Set<string>(),
    titles: new Set<string>(),
    pairs: new Set<string>(),
    exactKeys: new Set<string>(),
    exactKeyEligibleRows: 0,
    missingCompanyRows: 0,
    missingTitleRows: 0,
    missingCityRows: 0,
  };
  for (const job of jobs) addDistinctJob(acc, job);
  return {
    fetchedRows: jobs.length,
    distinctEmployers: acc.companies.size,
    distinctTitles: acc.titles.size,
    distinctEmployerTitlePairs: acc.pairs.size,
    distinctEmployerTitleCanonicalCityKeys: acc.exactKeys.size,
    exactKeyEligibleRows: acc.exactKeyEligibleRows,
    missingCompanyRows: acc.missingCompanyRows,
    missingTitleRows: acc.missingTitleRows,
    missingCityRows: acc.missingCityRows,
  };
}

function toArbeitnowDuplicateJob(
  job: RawJob & { posted_at_missing?: boolean },
): ArbeitnowDuplicateJob {
  return {
    id: job.id,
    source: "arbeitnow",
    atsType: job.ats_type ?? null,
    sourceName: job.source_name ?? null,
    url: job.url,
    title: job.title,
    company: job.company,
    city: job.city ?? null,
    canonicalCity: canonicalCityForJob(job),
    postedAt: job.posted_at_missing === true ? null : (job.posted_at ?? null),
    fetchedAt: job.fetched_at,
    dateUnknown: job.date_unknown,
    isPrimaryEmployerAts: false,
  };
}

function toComparisonDuplicateJob(job: ArbeitnowComparisonJob): ArbeitnowDuplicateJob {
  const atsType = job.atsType ?? null;
  return {
    id: job.id,
    source: "other",
    atsType,
    sourceName: job.sourceName ?? null,
    url: job.url,
    title: job.title,
    company: job.company,
    city: job.city,
    canonicalCity: canonicalCityForJob({ city: job.city }),
    postedAt: job.postedAt,
    fetchedAt: job.fetchedAt,
    dateUnknown: job.dateUnknown,
    isPrimaryEmployerAts: atsType !== null && !NON_EMPLOYER_ATS_TYPES.has(atsType),
  };
}

interface CandidateBucket {
  parts: ExactKeyParts;
  arbeitnowJobs: ArbeitnowDuplicateJob[];
  comparisonJobs: ArbeitnowDuplicateJob[];
}

function addToBucket(
  buckets: Map<string, CandidateBucket>,
  parts: ExactKeyParts,
  job: ArbeitnowDuplicateJob,
): void {
  let bucket = buckets.get(parts.exactKey);
  if (!bucket) {
    bucket = { parts, arbeitnowJobs: [], comparisonJobs: [] };
    buckets.set(parts.exactKey, bucket);
  }
  if (job.source === "arbeitnow") bucket.arbeitnowJobs.push(job);
  else bucket.comparisonJobs.push(job);
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function uniqueNullableTimestamps(values: readonly (string | null)[]): string[] {
  return uniqueSorted(values.filter((value): value is string => value !== null));
}

function finalizeGroup(bucket: CandidateBucket): ArbeitnowDuplicateCandidateGroup {
  const sortJobs = (jobs: ArbeitnowDuplicateJob[]) =>
    [...jobs].sort((left, right) => left.id.localeCompare(right.id));
  const arbeitnowJobs = sortJobs(bucket.arbeitnowJobs);
  const comparisonJobs = sortJobs(bucket.comparisonJobs);
  const allJobs = [...arbeitnowJobs, ...comparisonJobs];
  const primary = allJobs.filter((job) => job.isPrimaryEmployerAts);
  return {
    exactKey: bucket.parts.exactKey,
    normalizedCompany: bucket.parts.normalizedCompany,
    normalizedTitle: bucket.parts.normalizedTitle,
    canonicalCity: bucket.parts.canonicalCity,
    cityIdentityKey: bucket.parts.cityKey,
    arbeitnowJobs,
    comparisonJobs,
    alternateLinks: uniqueSorted(allJobs.map((job) => job.url)),
    primaryEmployerAtsPresent: primary.length > 0,
    primaryEmployerAtsJobs: primary,
    dateInspection: {
      arbeitnowPostedAt: uniqueNullableTimestamps(arbeitnowJobs.map((job) => job.postedAt)),
      comparisonPostedAt: uniqueNullableTimestamps(comparisonJobs.map((job) => job.postedAt)),
      arbeitnowFetchedAt: uniqueNullableTimestamps(arbeitnowJobs.map((job) => job.fetchedAt)),
      comparisonFetchedAt: uniqueNullableTimestamps(comparisonJobs.map((job) => job.fetchedAt)),
    },
    note: "exact_key_candidate_only_not_confirmed_syndication",
  };
}

export function buildDuplicateSection(
  arbeitnowJobs: readonly RawJob[],
  comparisonJobs: readonly ArbeitnowComparisonJob[],
): ArbeitnowDuplicateSection {
  const buckets = new Map<string, CandidateBucket>();
  for (const job of arbeitnowJobs) {
    const parts = buildExactKeyParts(job);
    if (parts) addToBucket(buckets, parts, toArbeitnowDuplicateJob(job));
  }
  for (const job of comparisonJobs) {
    const parts = buildExactKeyParts(job);
    if (parts) addToBucket(buckets, parts, toComparisonDuplicateJob(job));
  }
  const sortedBuckets = [...buckets.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, bucket]) => bucket);
  const internalGroups = sortedBuckets
    .filter((bucket) => bucket.arbeitnowJobs.length > 1)
    .map(finalizeGroup);
  const crossGroups = sortedBuckets
    .filter((bucket) => bucket.arbeitnowJobs.length > 0 && bucket.comparisonJobs.length > 0)
    .map(finalizeGroup);
  return {
    exactKeyDefinition: "normalized company + normalized title + canonical city identity",
    internalDuplicateGroups: internalGroups,
    crossSourceDuplicateCandidateGroups: crossGroups,
    internalDuplicateCandidateCount: internalGroups.reduce(
      (sum, group) => sum + group.arbeitnowJobs.length,
      0,
    ),
    crossSourceDuplicateCandidateGroupCount: crossGroups.length,
    crossSourceArbeitnowJobCount: crossGroups.reduce(
      (sum, group) => sum + group.arbeitnowJobs.length,
      0,
    ),
    olderOverlapReference: {
      count: 39,
      role: "lower_bound_snapshot_not_merge_target",
    },
    policy: {
      fuzzyMerge: false,
      autoDelete: false,
      claimsAllSimilaritiesAreDuplicates: false,
    },
  };
}
