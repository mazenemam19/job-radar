import { createHash } from "node:crypto";
import type { ATSConfig, ArbeitnowJob, FetcherResult } from "@/types";
import type { JobMode } from "@/lib/types";
import { locationHasNoPlaceContent } from "@/lib/job-normalization";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

const ARBEITNOW_FEED_URL = "https://www.arbeitnow.com/api/job-board-api";
/** Each feed page holds 300 listings; each run walks the newest pages only. */
const ARBEITNOW_MAX_PAGES = 3;
/** Pacing between page requests keeps the bounded walk a small, gentle burst
 *  under the free API's "please do not abuse" terms. */
const ARBEITNOW_PAGE_PACING_MS = 300;
const COMPACT_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

/**
 * Arbeitnow is a job board rather than a per-company ATS: one catalog row
 * dispatches the public feed, each listing's own company becomes the job's
 * `company`, and `source_name` stays "Arbeitnow" — the source credit the API
 * terms ask for, alongside the stored `url` linking back to the Arbeitnow
 * listing page (kept verbatim as the terms request).
 *
 * Source basis: https://www.arbeitnow.com/api/job-board-api, a free public
 * JSON API needing no key. Its `meta.terms` ask callers not to abuse the API,
 * to link back to the site, and to contact Arbeitnow for commercial use; its
 * `meta.info` states jobs update hourly, are ordered by `created_at` (newest
 * first), and paginate with `?page=N`. Each page returns 300 listings, so this
 * fetcher walks at most ARBEITNOW_MAX_PAGES pages with pacing between page
 * requests and relies on the twice-daily cron for refresh; duplicate `slug`
 * values across pages collapse to one entry. Coverage caveat: only the newest
 * 3 pages (up to 900 listings) are ingested per run — the full board is larger.
 */
export async function fetchArbeitnow(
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

  const live = walk.entries;
  const processed = processJobs(
    live.map((r) => ({
      id: `${mode}_arbeitnow_${sourceKey(r)}`,
      title: r.title,
      company:
        typeof r.company_name === "string" && r.company_name.trim()
          ? r.company_name.trim()
          : undefined,
      location: locationLabel(r.location),
      url: r.url.trim(),
      postedAt: toIsoDate(r.created_at),
      description: withTags(typeof r.description === "string" ? r.description : "", r.tags),
      employmentType: jobTypes(r.job_types),
      // `remote` is the board's own flag; non-remote listings stay undefined
      // so the normalizer infers the arrangement from location/title/body.
      workplaceType: r.remote === true ? "remote" : undefined,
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
  entries: ArbeitnowJob[];
  warnings: string[];
  firstPageError: string | null;
}

async function walkFeed(signal?: AbortSignal): Promise<FeedWalk> {
  const first = await fetchPage(1, signal);
  if (!first.ok) return { entries: [], warnings: [], firstPageError: first.error };

  const byKey = new Map<string, ArbeitnowJob>();
  addEntries(byKey, first.entries);
  const warnings: string[] = [];
  let hasNext = first.hasNext;
  let pageSize = first.entries.length;

  for (let page = 2; page <= ARBEITNOW_MAX_PAGES; page++) {
    if (!hasNext || pageSize === 0) break;
    await pacingWait(ARBEITNOW_PAGE_PACING_MS, signal);
    if (signal?.aborted) break;
    const outcome = await fetchPage(page, signal);
    if (!outcome.ok) {
      if (!signal?.aborted) warnings.push(`Arbeitnow page ${page} failed: ${outcome.error}`);
      break;
    }
    addEntries(byKey, outcome.entries);
    hasNext = outcome.hasNext;
    pageSize = outcome.entries.length;
  }

  return { entries: Array.from(byKey.values()), warnings, firstPageError: null };
}

type PageOutcome =
  | { ok: true; entries: unknown[]; hasNext: boolean }
  | { ok: false; error: string };

async function fetchPage(page: number, signal?: AbortSignal): Promise<PageOutcome> {
  const result = await safeFetchJson<unknown>(pageUrl(page), undefined, undefined, signal);
  if (!result.ok) return { ok: false, error: result.error };
  const feed = result.data;
  if (!isRecord(feed) || !Array.isArray(feed.data)) {
    return { ok: false, error: "Unexpected Arbeitnow feed shape (missing data array)" };
  }
  return { ok: true, entries: feed.data, hasNext: hasNextLink(feed.links) };
}

function pageUrl(page: number): string {
  return page === 1 ? ARBEITNOW_FEED_URL : `${ARBEITNOW_FEED_URL}?page=${page}`;
}

function locationLabel(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed && !locationHasNoPlaceContent(trimmed) ? trimmed : "";
}

function hasNextLink(links: unknown): boolean {
  return isRecord(links) && typeof links.next === "string" && links.next.trim().length > 0;
}

function addEntries(byKey: Map<string, ArbeitnowJob>, entries: unknown[]): void {
  for (const entry of entries) {
    if (!isArbeitnowJob(entry)) continue;
    const key = dedupeKey(entry);
    if (!byKey.has(key)) byKey.set(key, entry);
  }
}

function dedupeKey(r: ArbeitnowJob): string {
  const slug = typeof r.slug === "string" ? r.slug.trim().toLowerCase() : "";
  return slug ? `slug:${slug}` : `url:${r.url.trim()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isArbeitnowJob(entry: unknown): entry is ArbeitnowJob {
  return (
    isRecord(entry) &&
    typeof entry.title === "string" &&
    entry.title.trim().length > 0 &&
    typeof entry.url === "string" &&
    entry.url.trim().length > 0
  );
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];
}

function jobTypes(value: unknown): string | undefined {
  const types = stringList(value);
  return types.length ? types.join(" ") : undefined;
}

function toIsoDate(unixSeconds: unknown): string {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds)) return "";
  const date = new Date(unixSeconds * 1000);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function withTags(description: string, tags: unknown): string {
  const body = stripHtml(description);
  const list = stringList(tags);
  if (!list.length) return body;
  const line = `Tags: ${list.join(", ")}`;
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
 * Compact stable identity for a listing: the board's own slug when it is a
 * short token, otherwise a short content hash of the slug or listing URL.
 * Listing URLs are long and the cron's legacy-id lookup passes provider ids
 * through PostgREST `.in()` query strings, where long ids grow the request
 * URL; the compact form keeps it short.
 */
function sourceKey(r: ArbeitnowJob): string {
  const slug = typeof r.slug === "string" ? r.slug.trim() : "";
  if (COMPACT_SLUG.test(slug)) return slug;
  const identity = slug || r.url.trim();
  return createHash("sha256").update(identity).digest("hex").slice(0, 16);
}
