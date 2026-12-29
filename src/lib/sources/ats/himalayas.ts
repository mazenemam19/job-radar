import { createHash } from "node:crypto";
import type { ATSConfig, FetcherResult, HimalayasFeedResponse, HimalayasJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

const HIMALAYAS_FEED_URL = "https://himalayas.app/jobs/api";
/** The feed holds ~122k listings at 20/page; each run walks the newest pages only. */
const HIMALAYAS_MAX_PAGES = 5;
/** External rate-limit pacing between page requests — the bounded 5-request
 *  walk sits well within the keyed 60 requests/minute allowance. */
const HIMALAYAS_PAGE_PACING_MS = 300;

/**
 * Himalayas is a job board rather than a per-company ATS: one catalog row
 * dispatches the feed, each listing's own company becomes the job's `company`,
 * and `source_name` stays "Himalayas" — the source credit the API terms
 * require, alongside the stored `applicationLink` linking back to Himalayas
 * (kept verbatim, including its `utm_source=api` parameter, as the terms
 * require for every Apply action; listings without one are dropped).
 *
 * Source basis: https://himalayas.app/docs/remote-jobs-api (official
 * Himalayas-App/remote-jobs-api repo), a free public JSON API with no key
 * required; an optional free key lifts limits to 60 requests/minute and
 * 10,000/day. The browse feed returns up to 20 jobs per page and paginates by
 * `nextCursor`; this fetcher walks at most HIMALAYAS_MAX_PAGES pages (the 100
 * most recently updated listings) per run — the full ~122k-listing feed would
 * take thousands of requests, so only that window is ingested. Listings
 * already past `expiryDate` are dropped here, as the terms ask; logos are not
 * ingested; duplicate `guid` values across pages collapse to one entry.
 */
export async function fetchHimalayas(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const walk = await walkFeed(signal);

  if (walk.firstPageError) {
    return {
      jobs: [],
      rawCount: 0,
      error: walk.firstPageError,
      durationMs: Date.now() - t0,
      ok: false,
    };
  }

  const live = selectLive(walk.entries);
  const processed = processJobs(
    live.map((r) => ({
      id: `${mode}_himalayas_${sourceKey(r)}`,
      title: r.title,
      company: typeof r.companyName === "string" ? r.companyName : undefined,
      location: locationLabel(r.locationRestrictions),
      url: (r.applicationLink as string).trim(),
      postedAt: toIsoDate(r.pubDate),
      description: withCategories(
        typeof r.description === "string" ? r.description : "",
        r.categories,
      ),
      employmentType:
        typeof r.employmentType === "string" && r.employmentType.trim()
          ? r.employmentType.trim()
          : undefined,
      // The board lists remote roles only; `locationRestrictions` carries the
      // geographic restriction, not the arrangement.
      workplaceType: "remote",
    })),
    c,
    mode,
  );
  return {
    jobs: processed,
    rawCount: live.length,
    durationMs: Date.now() - t0,
    ok: true,
    ...(walk.warnings.length ? { warnings: walk.warnings } : {}),
  };
}

interface FeedWalk {
  entries: HimalayasJob[];
  warnings: string[];
  firstPageError: string | null;
}

async function walkFeed(signal?: AbortSignal): Promise<FeedWalk> {
  const first = await fetchPage(pageUrl(undefined), signal);
  if (!first.ok) return { entries: [], warnings: [], firstPageError: first.error };

  const byGuid = new Map<string, HimalayasJob>();
  addEntries(byGuid, first.jobs);
  const warnings: string[] = [];
  let cursor = first.nextCursor;

  for (let page = 2; page <= HIMALAYAS_MAX_PAGES; page++) {
    if (!cursor) break;
    await pacingWait(HIMALAYAS_PAGE_PACING_MS, signal);
    if (signal?.aborted) break;
    const outcome = await fetchPage(pageUrl(cursor), signal);
    if (!outcome.ok) {
      if (!signal?.aborted) warnings.push(`Himalayas page ${page} failed: ${outcome.error}`);
      break;
    }
    addEntries(byGuid, outcome.jobs);
    cursor = outcome.nextCursor;
  }

  return { entries: Array.from(byGuid.values()), warnings, firstPageError: null };
}

function addEntries(byGuid: Map<string, HimalayasJob>, entries: unknown[]): void {
  for (const entry of entries) {
    if (isHimalayasJob(entry)) byGuid.set(entry.guid.trim().toLowerCase(), entry);
  }
}

type PageOutcome =
  | { ok: true; jobs: unknown[]; nextCursor: string | undefined }
  | { ok: false; error: string };

async function fetchPage(url: string, signal?: AbortSignal): Promise<PageOutcome> {
  const result = await safeFetchJson<HimalayasFeedResponse>(url, undefined, undefined, signal);
  if (!result.ok) return { ok: false, error: result.error };
  const feed: unknown = result.data;
  if (!isRecord(feed) || !Array.isArray(feed.jobs)) {
    return { ok: false, error: "Unexpected Himalayas feed shape (missing jobs array)" };
  }
  const nextCursor =
    typeof feed.nextCursor === "string" && feed.nextCursor ? feed.nextCursor : undefined;
  return { ok: true, jobs: feed.jobs, nextCursor };
}

function pageUrl(cursor: string | undefined): string {
  return cursor
    ? `${HIMALAYAS_FEED_URL}?limit=20&cursor=${encodeURIComponent(cursor)}`
    : `${HIMALAYAS_FEED_URL}?limit=20`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isHimalayasJob(entry: unknown): entry is HimalayasJob {
  return (
    isRecord(entry) &&
    typeof entry.guid === "string" &&
    entry.guid.trim().length > 0 &&
    typeof entry.title === "string" &&
    entry.title.trim().length > 0
  );
}

function selectLive(entries: HimalayasJob[]): HimalayasJob[] {
  const nowSec = Math.floor(Date.now() / 1000);
  return entries.filter(
    (r) =>
      !(typeof r.expiryDate === "number" && r.expiryDate < nowSec) &&
      typeof r.applicationLink === "string" &&
      r.applicationLink.trim().length > 0,
  );
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];
}

function locationLabel(restrictions: unknown): string {
  const places = stringList(restrictions);
  return places.length ? places.join(", ") : "Worldwide";
}

function toIsoDate(unixSeconds: unknown): string {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds)) return "";
  const date = new Date(unixSeconds * 1000);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function withCategories(description: string, categories: unknown): string {
  const body = stripHtml(description);
  const cats = stringList(categories);
  if (!cats.length) return body;
  const line = `Categories: ${cats.join(", ")}`;
  return body ? `${body}\n\n${line}` : line;
}

function pacingWait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Compact stable identity for a listing: company slug + job slug parsed from
 * the guid URL. The raw guid is a full URL, and the cron's legacy-id lookup
 * passes provider ids through PostgREST `.in()` query strings, where long
 * ids grow the request URL; the compact form keeps it short. Non-URL guids
 * fall back to a short content hash.
 */
function sourceKey(r: HimalayasJob): string {
  return parseGuidSlug(r) ?? createHash("sha256").update(r.guid).digest("hex").slice(0, 16);
}

function parseGuidSlug(r: HimalayasJob): string | null {
  let url: URL;
  try {
    url = new URL(r.guid);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const jobSlug = pickJobSlug(parts);
  if (!jobSlug) return null;
  const company = companyFromParts(r, parts);
  return company ? `${company}_${jobSlug}` : jobSlug;
}

function pickJobSlug(parts: string[]): string {
  const jobsOffset = parts.lastIndexOf("jobs");
  if (jobsOffset >= 0) return parts[jobsOffset + 1] ?? "";
  return parts[parts.length - 1] ?? "";
}

function companyFromParts(r: HimalayasJob, parts: string[]): string {
  const slug = r.companySlug?.trim();
  if (slug) return slug;
  const offset = parts.indexOf("companies");
  return offset >= 0 ? (parts[offset + 1] ?? "") : "";
}
