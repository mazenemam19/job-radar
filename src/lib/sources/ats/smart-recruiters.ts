import type { ATSConfig, ATSRawInput, FetcherResult, SRJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { parseJsonBody, safeFetch, safeFetchJson } from "./http";
import { processJobs, stripHtml, pLimit } from "./job-processing";
import {
  getKnownSmartRecruitersDescription,
  rememberSmartRecruitersDescription,
  smartRecruitersDescriptionKey,
} from "./known-jobs";

const SECTION_PRIORITY = [
  { key: "jobDescription", defaultLabel: "Job Description" },
  { key: "qualifications", defaultLabel: "Qualifications" },
  { key: "additionalInformation", defaultLabel: "Additional Information" },
  { key: "companyDescription", defaultLabel: "Company Description" },
] as const;

type DetailFailureReason = "network" | "http" | "json" | "schema" | "blank";

interface SmartRecruitersHydrationCounts {
  listed: number;
  hydrated: number;
  staleFallback: number;
  failed: number;
  deferred: number;
  blankInvalid: number;
}

type DetailOutcome =
  | { kind: "hydrated"; description: string }
  | { kind: "failed"; reason: DetailFailureReason };

type ResolvedJobOutcome =
  | { kind: "usable"; description: string; stale: boolean; reason?: DetailFailureReason }
  | { kind: "deferred"; reason: DetailFailureReason };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type SmartRecruitersDetailParseResult =
  | { ok: true; description: string }
  | { ok: false; reason: "schema" | "blank" };

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function employmentLabel(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (isRecord(value) && typeof value.label === "string" && value.label.trim())
    return value.label.trim();
  return null;
}

function optionalString(record: Record<string, unknown>, key: string): string | null | undefined {
  const value = record[key];
  if (value === undefined) return null;
  return typeof value === "string" ? value : undefined;
}

function readSection(
  rawSection: unknown,
  defaultLabel: string,
): { ok: true; part: string | null } | { ok: false } {
  if (rawSection == null) return { ok: true, part: null };
  if (!isRecord(rawSection)) return { ok: false };
  const title = optionalString(rawSection, "title");
  const text = optionalString(rawSection, "text");
  if (title === undefined || text === undefined) return { ok: false };

  const strippedText = text ? stripHtml(text) : "";
  if (!strippedText) return { ok: true, part: null };
  const label = title ? stripHtml(title) : "";
  return { ok: true, part: `${label || defaultLabel}\n${strippedText}` };
}

export function parseSmartRecruitersDetail(payload: unknown): SmartRecruitersDetailParseResult {
  if (!isRecord(payload)) return { ok: false, reason: "schema" };
  const jobAd = payload.jobAd;
  if (!isRecord(jobAd)) return { ok: false, reason: "schema" };
  const sections = jobAd.sections;
  if (!isRecord(sections)) return { ok: false, reason: "schema" };

  const parts: string[] = [];
  for (const { key, defaultLabel } of SECTION_PRIORITY) {
    const section = readSection(sections[key], defaultLabel);
    if (!section.ok) return { ok: false, reason: "schema" };
    if (section.part) parts.push(section.part);
  }

  if (parts.length === 0) return { ok: false, reason: "blank" };
  return { ok: true, description: parts.join("\n\n") };
}

function normalizeListItem(item: unknown): SRJob | null {
  if (!isRecord(item)) return null;
  const id = stringOrNull(item.id);
  const name = stringOrNull(item.name);
  const ref = stringOrNull(item.ref);
  if (!id || !name || !ref) return null;
  const fullLocation = isRecord(item.location)
    ? (stringOrNull(item.location.fullLocation) ?? "")
    : "";
  return {
    id,
    name,
    ref,
    location: { fullLocation },
    releasedDate: stringOrNull(item.releasedDate) ?? "",
    typeOfEmployment: employmentLabel(item.typeOfEmployment),
    employmentType: stringOrNull(item.employmentType),
    workplaceType: stringOrNull(item.workplaceType),
  };
}

function parseListResponse(data: unknown): { ok: true; content: SRJob[] } | { ok: false } {
  if (!isRecord(data) || !Array.isArray(data.content)) return { ok: false };
  const content: SRJob[] = [];
  for (const item of data.content) {
    const normalized = normalizeListItem(item);
    if (!normalized) return { ok: false };
    content.push(normalized);
  }
  return { ok: true, content };
}

async function fetchDetail(r: SRJob, signal?: AbortSignal): Promise<DetailOutcome> {
  try {
    const res = await safeFetch(r.ref, undefined, undefined, signal);
    if (!res) return { kind: "failed", reason: "network" };
    if (!res.ok) return { kind: "failed", reason: "http" };
    const parsed = await parseJsonBody<unknown>(res);
    if (!parsed.ok) return { kind: "failed", reason: "json" };
    const extracted = parseSmartRecruitersDetail(parsed.data);
    if (!extracted.ok) return { kind: "failed", reason: extracted.reason };
    return { kind: "hydrated", description: extracted.description };
  } catch {
    return { kind: "failed", reason: signal?.aborted ? "network" : "json" };
  }
}

async function resolveJobOutcome(
  c: ATSConfig,
  r: SRJob,
  signal?: AbortSignal,
): Promise<ResolvedJobOutcome> {
  const listingUrl = `https://jobs.smartrecruiters.com/${c.slug}/${r.id}`;
  const knownKey = smartRecruitersDescriptionKey(c.slug, r.id, listingUrl);
  const detail = await fetchDetail(r, signal);
  if (detail.kind === "hydrated") {
    rememberSmartRecruitersDescription(knownKey, detail.description);
    return { kind: "usable", description: detail.description, stale: false };
  }
  const prior = getKnownSmartRecruitersDescription(knownKey);
  if (prior && prior.trim().length > 0) {
    return { kind: "usable", description: prior, stale: true, reason: detail.reason };
  }
  return { kind: "deferred", reason: detail.reason };
}

function hydrationWarning(
  counts: SmartRecruitersHydrationCounts,
  reasons: Record<DetailFailureReason, number>,
): string {
  const staleNote =
    counts.staleFallback > 0 ? " — stale fallback retained prior nonblank descriptions" : "";
  return (
    `SmartRecruiters hydration: listed=${counts.listed} hydrated=${counts.hydrated} ` +
    `staleFallback=${counts.staleFallback} failed=${counts.failed} ` +
    `deferred=${counts.deferred} blankInvalid=${counts.blankInvalid} ` +
    `(http=${reasons.http} network=${reasons.network} json=${reasons.json} ` +
    `schema=${reasons.schema} blank=${reasons.blank})${staleNote}`
  );
}

function recordFailure(
  reason: DetailFailureReason,
  stale: boolean,
  counts: SmartRecruitersHydrationCounts,
  reasons: Record<DetailFailureReason, number>,
): void {
  counts.failed += 1;
  if (stale) counts.staleFallback += 1;
  else counts.deferred += 1;
  reasons[reason] += 1;
  if (reason === "schema" || reason === "blank") counts.blankInvalid += 1;
}

function toRawInput(r: SRJob, c: ATSConfig, mode: JobMode, description: string): ATSRawInput {
  return {
    id: `${mode}_sr_${c.slug}_${r.id}`,
    title: r.name,
    location: r.location.fullLocation ?? "",
    url: `https://jobs.smartrecruiters.com/${c.slug}/${r.id}`,
    postedAt: r.releasedDate,
    description,
    employmentType: employmentLabel(r.typeOfEmployment) ?? r.employmentType ?? undefined,
    workplaceType: r.workplaceType ?? undefined,
  };
}

function recordOutcome(
  outcome: ResolvedJobOutcome | undefined,
  r: SRJob,
  c: ATSConfig,
  mode: JobMode,
  counts: SmartRecruitersHydrationCounts,
  reasons: Record<DetailFailureReason, number>,
  rawInputs: ATSRawInput[],
): void {
  if (!outcome || outcome.kind === "deferred") {
    recordFailure(outcome?.reason ?? "network", false, counts, reasons);
    return;
  }
  if (outcome.stale) {
    recordFailure(outcome.reason ?? "network", true, counts, reasons);
  } else {
    counts.hydrated += 1;
  }
  rawInputs.push(toRawInput(r, c, mode, outcome.description));
}

export async function fetchSmartRecruiters(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = `https://api.smartrecruiters.com/v1/companies/${c.slug}/postings`;
  const result = await safeFetchJson<unknown>(url, undefined, undefined, signal);

  if (!result.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: result.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const list = parseListResponse(result.data);
  if (!list.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: "Invalid SmartRecruiters list response shape",
      durationMs: Date.now() - t0,
      ok: false,
    };

  const { content } = list;
  const rawCount = content.length;

  const outcomes = await pLimit(
    content.map((r) => () => resolveJobOutcome(c, r, signal)),
    5,
  );

  const counts: SmartRecruitersHydrationCounts = {
    listed: rawCount,
    hydrated: 0,
    staleFallback: 0,
    failed: 0,
    deferred: 0,
    blankInvalid: 0,
  };
  const reasons: Record<DetailFailureReason, number> = {
    network: 0,
    http: 0,
    json: 0,
    schema: 0,
    blank: 0,
  };
  const rawInputs: ATSRawInput[] = [];

  content.forEach((r, index) => {
    recordOutcome(outcomes[index], r, c, mode, counts, reasons, rawInputs);
  });

  const warning = counts.failed > 0 ? hydrationWarning(counts, reasons) : null;

  if (rawCount > 0 && counts.hydrated + counts.staleFallback === 0) {
    return {
      jobs: [],
      rawCount,
      error: `SmartRecruiters hydration failed for all ${rawCount} listed postings`,
      ...(warning ? { warnings: [warning] } : {}),
      durationMs: Date.now() - t0,
      ok: false,
    };
  }

  const processed = processJobs(rawInputs, c, mode);
  return {
    jobs: processed,
    rawCount,
    ...(warning ? { warnings: [warning] } : {}),
    durationMs: Date.now() - t0,
    ok: true,
  };
}
