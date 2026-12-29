import type { ATSConfig, FetcherResult, HimalayasFeedResponse, HimalayasJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

const HIMALAYAS_FEED_URL = "https://himalayas.app/jobs/api";
/** The feed holds ~122k listings at 20/page; each run walks the newest pages only. */
const HIMALAYAS_MAX_PAGES = 5;
/** External rate-limit pacing between page requests (free key allows 60/min). */
const HIMALAYAS_PAGE_PACING_MS = 300;

/**
 * Himalayas is a job board rather than a per-company ATS: one catalog row
 * dispatches the feed, each listing's own company becomes the job's `company`,
 * and `source_name` stays "Himalayas" — the source credit the API terms
 * require, alongside the stored `applicationLink` linking back to Himalayas
 * (kept verbatim, including its `utm_source=api` parameter, as the terms
 * require for every Apply action).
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
  const jobsByGuid = new Map<string, HimalayasJob>();
  const warnings: string[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < HIMALAYAS_MAX_PAGES; page++) {
    if (page > 0) {
      await new Promise((resolve) => setTimeout(resolve, HIMALAYAS_PAGE_PACING_MS));
    }
    const url = cursor
      ? `${HIMALAYAS_FEED_URL}?limit=20&cursor=${encodeURIComponent(cursor)}`
      : `${HIMALAYAS_FEED_URL}?limit=20`;
    const result = await safeFetchJson<HimalayasFeedResponse>(url, undefined, undefined, signal);

    if (!result.ok) {
      if (page === 0)
        return {
          jobs: [],
          rawCount: 0,
          error: result.error,
          durationMs: Date.now() - t0,
          ok: false,
        };
      warnings.push(`Himalayas page ${page + 1} failed: ${result.error}`);
      break;
    }

    const pageJobs = Array.isArray(result.data.jobs) ? result.data.jobs : [];
    for (const job of pageJobs) {
      if (job && typeof job.guid === "string" && job.guid.trim()) {
        jobsByGuid.set(job.guid, job);
      }
    }
    cursor = result.data.nextCursor;
    if (!cursor) break;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const live = Array.from(jobsByGuid.values()).filter(
    (r) => !(typeof r.expiryDate === "number" && r.expiryDate < nowSec),
  );
  const rawCount = live.length;
  const processed = processJobs(
    live.map((r) => ({
      id: `${mode}_himalayas_${sourceKey(r)}`,
      title: r.title,
      company: r.companyName,
      location: locationLabel(r.locationRestrictions),
      url: r.applicationLink?.trim() || r.guid,
      postedAt: toIsoDate(r.pubDate),
      description: withCategories(r.description, r.categories),
      employmentType: r.employmentType?.trim() || undefined,
      // The board lists remote roles only; `locationRestrictions` carries the
      // geographic restriction, not the arrangement.
      workplaceType: "remote",
    })),
    c,
    mode,
  );
  return {
    jobs: processed,
    rawCount,
    durationMs: Date.now() - t0,
    ok: true,
    ...(warnings.length ? { warnings } : {}),
  };
}

function locationLabel(restrictions: string[] | undefined): string {
  const places = (restrictions ?? []).map((s) => s.trim()).filter(Boolean);
  return places.length ? places.join(", ") : "Worldwide";
}

/**
 * Compact stable identity for a listing: company slug + job slug parsed from
 * the guid URL. The raw guid is a full URL, and the cron's legacy-id lookup
 * passes provider ids through PostgREST `.in()` query strings, where 100
 * full-URL ids overflow the request URL; the compact form keeps it short.
 * Non-URL guids fall back to the raw value.
 */
function sourceKey(r: HimalayasJob): string {
  try {
    const url = new URL(r.guid);
    const parts = url.pathname.split("/").filter(Boolean);
    const jobSlug = parts[parts.length - 1] ?? "";
    if (jobSlug) {
      const companyOffset = parts.indexOf("companies");
      const company =
        r.companySlug?.trim() || (companyOffset >= 0 ? (parts[companyOffset + 1] ?? "") : "");
      return company ? `${company}_${jobSlug}` : jobSlug;
    }
  } catch {
    // Non-URL guids use the raw value below.
  }
  return r.guid;
}

function toIsoDate(unixSeconds: number | undefined): string {
  return typeof unixSeconds === "number" && Number.isFinite(unixSeconds)
    ? new Date(unixSeconds * 1000).toISOString()
    : "";
}

function withCategories(description: string, categories: string[] | undefined): string {
  const body = stripHtml(description);
  const cats = (categories ?? []).filter(Boolean);
  if (!cats.length) return body;
  const line = `Categories: ${cats.join(", ")}`;
  return body ? `${body}\n\n${line}` : line;
}
