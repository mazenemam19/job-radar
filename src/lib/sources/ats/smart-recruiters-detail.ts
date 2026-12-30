import type { ATSConfig, SRJob } from "@/types";
import { parseJsonBody, safeFetch, safeFetchJson } from "./http";
import { stripHtml } from "./job-processing";

const SECTION_PRIORITY = [
  { key: "jobDescription", defaultLabel: "Job Description" },
  { key: "qualifications", defaultLabel: "Qualifications" },
  { key: "additionalInformation", defaultLabel: "Additional Information" },
  { key: "companyDescription", defaultLabel: "Company Description" },
] as const;

export type DetailFailureReason = "network" | "http" | "json" | "schema" | "blank";

export type DetailOutcome =
  | { kind: "hydrated"; description: string }
  | { kind: "failed"; reason: DetailFailureReason };

export type SmartRecruitersDetailParseResult =
  | { ok: true; description: string }
  | { ok: false; reason: "schema" | "blank" };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function employmentLabel(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (!isRecord(value)) return null;
  if (typeof value.label === "string" && value.label.trim()) return value.label.trim();
  if (typeof value.id === "string" && value.id.trim()) return value.id.trim();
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

function isAllowedDetailRef(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      url.hostname === "api.smartrecruiters.com" &&
      url.pathname.startsWith("/v1/companies/")
    );
  } catch {
    return false;
  }
}

export async function fetchSmartRecruitersDetail(
  r: SRJob,
  signal?: AbortSignal,
): Promise<DetailOutcome> {
  if (!isAllowedDetailRef(r.ref)) return { kind: "failed", reason: "schema" };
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

export function smartRecruitersListingUrl(slug: string, providerId: string): string {
  return `https://jobs.smartrecruiters.com/${slug}/${providerId}`;
}

export const SMARTRECRUITERS_LIST_PAGE_LIMIT = 100;
export const SMARTRECRUITERS_MAX_LIST_PAGES = 100;

type SmartRecruitersListPage = {
  totalFound: number;
  content: SRJob[];
  limit: number;
  offset: number;
};
type SmartRecruitersListParseResult = { ok: true; page: SmartRecruitersListPage } | { ok: false };
export interface SmartRecruitersWalkResult {
  state: "complete" | "deferred" | "partial";
  content: SRJob[];
  pages: number;
  listed: number;
  returned: number;
  total: number;
  reason: string | null;
  error: string | null;
}
type WalkProgress = Pick<SmartRecruitersWalkResult, "pages" | "listed" | "returned" | "total">;
type WalkFailure = { ok: false; reason: string; error: string };

function isIntegerAtLeast(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

function resolveWorkplaceType(
  item: Record<string, unknown>,
  location: Record<string, unknown> | null,
): string | null {
  const explicit = stringOrNull(item.workplaceType);
  if (explicit) return explicit;
  if (location?.remote === true) return "remote";
  return location?.hybrid === true ? "hybrid" : null;
}

function normalizeListItem(item: unknown): SRJob | null {
  if (!isRecord(item)) return null;
  const id = stringOrNull(item.id);
  const name = stringOrNull(item.name);
  const ref = stringOrNull(item.ref);
  if (!id || !name || !ref) return null;
  const location = isRecord(item.location) ? item.location : null;
  return {
    id,
    name,
    ref,
    location: { fullLocation: location ? (stringOrNull(location.fullLocation) ?? "") : "" },
    releasedDate: stringOrNull(item.releasedDate) ?? "",
    typeOfEmployment: employmentLabel(item.typeOfEmployment),
    employmentType: stringOrNull(item.employmentType),
    workplaceType: resolveWorkplaceType(item, location),
  };
}

function parseListResponse(data: unknown): SmartRecruitersListParseResult {
  if (!isRecord(data)) return { ok: false };
  const { totalFound, limit, offset, content: rawContent } = data;
  if (!isIntegerAtLeast(totalFound, 0) || !isIntegerAtLeast(limit, 1)) return { ok: false };
  if (!isIntegerAtLeast(offset, 0) || !Array.isArray(rawContent)) return { ok: false };
  const content: SRJob[] = [];
  for (const item of rawContent) {
    const normalized = normalizeListItem(item);
    if (!normalized) return { ok: false };
    content.push(normalized);
  }
  return { ok: true, page: { totalFound, content, limit, offset } };
}

function listFailureReason(error: string): string {
  if (error.startsWith("HTTP ")) return "http";
  if (error === "Network/Timeout") return "network";
  if (error.startsWith("Non-JSON response") || error.startsWith("Parse Error")) return "json";
  return "list";
}

function partialWalk(progress: WalkProgress, reason: string, error: string) {
  return { state: "partial" as const, content: [], ...progress, reason, error };
}

async function fetchListPage(
  baseUrl: string,
  offset: number,
  pageNumber: number,
  signal?: AbortSignal,
): Promise<{ ok: true; page: SmartRecruitersListPage } | WalkFailure> {
  const url = `${baseUrl}?limit=${SMARTRECRUITERS_LIST_PAGE_LIMIT}&offset=${offset}`;
  const result = await safeFetchJson<unknown>(url, undefined, undefined, signal);
  if (!result.ok) {
    if (signal?.aborted && result.error === "Network/Timeout") {
      const error =
        pageNumber === 1
          ? result.error
          : `SmartRecruiters list walk aborted at page ${pageNumber} (offset=${offset})`;
      return { ok: false, reason: "aborted", error };
    }
    const error =
      pageNumber === 1
        ? result.error
        : `SmartRecruiters list page ${pageNumber} (offset=${offset}) failed: ${result.error}`;
    return { ok: false, reason: listFailureReason(result.error), error };
  }
  const parsed = parseListResponse(result.data);
  if (!parsed.ok) {
    const error =
      pageNumber === 1 && offset === 0
        ? "Invalid SmartRecruiters list response shape"
        : `Invalid SmartRecruiters list response shape at page ${pageNumber} (offset=${offset})`;
    return { ok: false, reason: "malformed-page", error };
  }
  return { ok: true, page: parsed.page };
}

function validateListPage(
  page: SmartRecruitersListPage,
  offset: number,
  pageNumber: number,
  total: number,
): { ok: true; total: number } | WalkFailure {
  if (page.offset !== offset) {
    const error = `SmartRecruiters list cursor mismatch at page ${pageNumber}: requested offset ${offset}, received ${page.offset}`;
    return { ok: false, reason: "non-advancing-cursor", error };
  }
  if (pageNumber === 1) return { ok: true, total: page.totalFound };
  if (page.totalFound === total) return { ok: true, total };
  const error = `SmartRecruiters list totalFound changed from ${total} to ${page.totalFound} at page ${pageNumber} (offset=${offset})`;
  return { ok: false, reason: "changing-total", error };
}

function appendUnique(items: SRJob[], unique: Map<string, SRJob>, content: SRJob[]): number {
  let newUnique = 0;
  for (const item of items) {
    if (unique.has(item.id)) continue;
    unique.set(item.id, item);
    content.push(item);
    newUnique += 1;
  }
  return newUnique;
}

function walkPreflight(
  signal: AbortSignal | undefined,
  pages: number,
  offset: number,
  listed: number,
  total: number,
): { reason: string; error: string } | null {
  if (signal?.aborted) {
    const error =
      pages === 0
        ? "Network/Timeout"
        : `SmartRecruiters list walk aborted at page ${pages + 1} (offset=${offset}, listed=${listed}/${total})`;
    return { reason: "aborted", error };
  }
  if (pages >= SMARTRECRUITERS_MAX_LIST_PAGES) {
    const error = `SmartRecruiters list walk stopped at page cap ${SMARTRECRUITERS_MAX_LIST_PAGES} (offset=${offset}, listed=${listed}/${total})`;
    return { reason: "page-cap", error };
  }
  return null;
}

export async function enumerateSmartRecruiters(
  c: ATSConfig,
  signal: AbortSignal | undefined,
  pagingEnabled: boolean,
): Promise<SmartRecruitersWalkResult> {
  const baseUrl = `https://api.smartrecruiters.com/v1/companies/${c.slug}/postings`;
  const unique = new Map<string, SRJob>();
  const content: SRJob[] = [];
  let offset = 0;
  let pages = 0;
  let returned = 0;
  let total = 0;
  const progress = (): WalkProgress => ({ pages, listed: unique.size, returned, total });
  const fail = (reason: string, error: string) => partialWalk(progress(), reason, error);
  const finish = (state: "complete" | "deferred", reason: string | null) => ({
    state,
    content,
    ...progress(),
    reason,
    error: null,
  });

  for (;;) {
    const preflight = walkPreflight(signal, pages, offset, unique.size, total);
    if (preflight) return fail(preflight.reason, preflight.error);
    const pageNumber = pages + 1;
    pages += 1;
    const fetched = await fetchListPage(baseUrl, offset, pageNumber, signal);
    if (!fetched.ok) return fail(fetched.reason, fetched.error);
    const page = fetched.page;
    const validated = validateListPage(page, offset, pageNumber, total);
    if (!validated.ok) return fail(validated.reason, validated.error);
    total = validated.total;
    returned += page.content.length;
    const newUnique = appendUnique(page.content, unique, content);
    const nextOffset = offset + page.content.length;
    if (nextOffset > total) {
      const error = `SmartRecruiters list page ${pageNumber} (offset=${offset}) returned ${page.content.length} items beyond totalFound=${total}`;
      return fail("page-overshoot", error);
    }
    if (nextOffset >= total) return finish("complete", null);
    if (page.content.length === 0) {
      const error = `SmartRecruiters list empty page at page ${pageNumber} (offset=${offset}, listed=${unique.size}/${total})`;
      return fail("empty-page", error);
    }
    if (!pagingEnabled) return finish("deferred", "paging-disabled");
    if (newUnique === 0) {
      const error = `SmartRecruiters list page ${pageNumber} (offset=${offset}) added no new postings (${unique.size}/${total})`;
      return fail("no-progress", error);
    }
    offset = nextOffset;
  }
}
