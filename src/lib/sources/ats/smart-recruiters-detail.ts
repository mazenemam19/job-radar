import type { SRJob } from "@/types";
import { parseJsonBody, safeFetch } from "./http";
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
