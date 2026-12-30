import { createHash } from "crypto";
import type { RawJob } from "../types";

export const RAW_JOB_CONTENT_HASH_VERSION = 1;

export function resolveWorkAuthorizationStatus(
  job: Pick<RawJob, "work_authorization_status" | "visa_sponsorship">,
): NonNullable<RawJob["work_authorization_status"]> {
  return (
    job.work_authorization_status ?? (job.visa_sponsorship ? "sponsorship_available" : "unclear")
  );
}

export type RawJobLineageBasis = "observed" | "legacy_baseline";

export type RawJobUpsertOutcome = "inserted" | "changed" | "unchanged";

export interface RawJobContentFingerprint {
  hash_version: number;
  title: string;
  company: string;
  url: string;
  description: string;
  location: string;
  country: string;
  country_code: string;
  city: string;
  source_location: string;
  workplace_type: string;
  employment_types: string[];
  is_remote: boolean;
  salary: string;
  visa_sponsorship: boolean;
  work_authorization_status: string;
  work_authorization_evidence: string;
  language_requirements: string[];
  language_evidence: string;
  source_country_code: string;
  date_unknown: boolean;
  posted_at: string | null;
}

const TRACKING_QUERY_PARAM = /^utm_/i;

function normalizeText(value: string | null | undefined): string {
  if (!value) return "";
  return value.normalize("NFC").replace(/\s+/g, " ").trim();
}

function normalizeCode(value: string | null | undefined): string {
  return normalizeText(value).toUpperCase();
}

function normalizeStringSet(values: readonly string[] | null | undefined): string[] {
  const normalized = (values ?? []).map((value) => normalizeText(value)).filter(Boolean);
  return Array.from(new Set(normalized)).sort();
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalizeUrl(raw: string | null | undefined): string {
  const trimmed = normalizeText(raw);
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    url.hash = "";
    const kept = Array.from(url.searchParams.entries())
      .filter(([key]) => !TRACKING_QUERY_PARAM.test(key))
      .sort(([leftKey, leftValue], [rightKey, rightValue]) =>
        leftKey === rightKey
          ? compareCodeUnits(leftValue, rightValue)
          : compareCodeUnits(leftKey, rightKey),
      );
    url.search = "";
    for (const [key, value] of kept) url.searchParams.append(key, value);
    return url.toString();
  } catch {
    return trimmed;
  }
}

function normalizePostedAt(job: RawJob): string | null {
  if (job.date_unknown) return null;
  const raw = normalizeText(job.posted_at);
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return raw;
  return new Date(parsed).toISOString();
}

export function rawJobContentFingerprint(job: RawJob): RawJobContentFingerprint {
  return {
    hash_version: RAW_JOB_CONTENT_HASH_VERSION,
    title: normalizeText(job.title),
    company: normalizeText(job.company),
    url: canonicalizeUrl(job.url),
    description: normalizeText(job.description),
    location: normalizeText(job.location),
    country: normalizeText(job.country),
    country_code: normalizeCode(job.country_code),
    city: normalizeText(job.city),
    source_location: normalizeText(job.source_location ?? job.location),
    workplace_type: normalizeText(job.workplace_type ?? "unknown").toLowerCase(),
    employment_types: normalizeStringSet(job.employment_types),
    is_remote: Boolean(job.is_remote),
    salary: normalizeText(job.salary),
    visa_sponsorship: Boolean(job.visa_sponsorship),
    work_authorization_status: normalizeText(resolveWorkAuthorizationStatus(job)).toLowerCase(),
    work_authorization_evidence: normalizeText(job.work_authorization_evidence),
    language_requirements: normalizeStringSet(job.language_requirements),
    language_evidence: normalizeText(job.language_evidence),
    source_country_code: normalizeCode(job.source_country_code),
    date_unknown: Boolean(job.date_unknown),
    posted_at: normalizePostedAt(job),
  };
}

export function computeRawJobContentHash(job: RawJob): string {
  const fingerprint = rawJobContentFingerprint(job);
  const digest = createHash("sha256").update(JSON.stringify(fingerprint)).digest("hex");
  return `v${RAW_JOB_CONTENT_HASH_VERSION}:${digest}`;
}
