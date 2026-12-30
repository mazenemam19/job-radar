import { createHash } from "node:crypto";
import type { ATSConfig, FetcherResult, WorkingNomadsJob } from "@/types";
import { locationHasNoPlaceContent } from "@/lib/job-normalization";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

const WORKING_NOMADS_FEED_URL = "https://www.workingnomads.com/api/exposed_jobs/";

/**
 * Working Nomads is a job board rather than a per-company ATS: one catalog row
 * dispatches the public feed, each listing's own company becomes the job's
 * `company`, and `source_name` stays "Working Nomads" while the stored `url`
 * links back to Working Nomads (each feed `url` is a
 * `https://www.workingnomads.com/job/go/<id>/` redirect to the offer, kept
 * verbatim).
 *
 * Source basis: GET https://www.workingnomads.com/api/exposed_jobs/ is a free
 * public JSON feed with no key, returning the full exposed list in a single
 * response (35 entries, ~204 KB as verified on 2026-12-29) with no pagination
 * or cursor. Entries carry `url`, `title`, an HTML `description`,
 * `company_name`, `category_name`, a comma-separated `tags` string, a
 * `location` restriction, and an ISO 8601 `pub_date` with offset; duplicate
 * numeric ids collapse to one entry.
 *
 * Rate policy: no numeric rate limit is documented for the endpoint; a single
 * bounded request per cron run at the existing cron cadence is conservative.
 * Terms uncertainty: the site's `/terms` path returned 404 during the
 * 2026-12-29 verification, so no written API terms or attribution clause could
 * be confirmed; the integration nevertheless credits the board through
 * `source_name` and stores each listing `url` verbatim as the link-back. If
 * Working Nomads publishes terms later, re-verify this policy against them.
 */
export async function fetchWorkingNomads(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const result = await safeFetchJson<unknown>(
    WORKING_NOMADS_FEED_URL,
    undefined,
    undefined,
    signal,
  );
  if (!result.ok) return failed(result.error, t0);

  const feed: unknown = result.data;
  if (!Array.isArray(feed)) {
    return failed("Unexpected Working Nomads feed shape (expected a JSON array)", t0);
  }

  const entries = collectJobs(feed);
  const processed = processJobs(
    entries.map((r) => {
      const url = r.url.trim();
      const location = trimmedString(r.location);
      return {
        id: `${mode}_workingnomads_${sourceKey(url)}`,
        title: r.title,
        company: trimmedString(r.company_name),
        location: location && !locationHasNoPlaceContent(location) ? location : "",
        url,
        postedAt: toIsoTimestamp(r.pub_date),
        description: withBoardMetadata(
          typeof r.description === "string" ? r.description : "",
          r.category_name,
          r.tags,
        ),
        // The board lists remote roles only; `location` carries the geographic
        // restriction, not the arrangement.
        workplaceType: "remote",
      };
    }),
    c,
    mode,
  );
  return {
    jobs: processed,
    rawCount: entries.length,
    durationMs: Date.now() - t0,
    ok: true,
  };
}

function failed(error: string, t0: number): FetcherResult {
  return {
    jobs: [],
    rawCount: 0,
    error,
    durationMs: Date.now() - t0,
    ok: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isWorkingNomadsJob(entry: unknown): entry is WorkingNomadsJob {
  return (
    isRecord(entry) &&
    typeof entry.url === "string" &&
    entry.url.trim().length > 0 &&
    typeof entry.title === "string" &&
    entry.title.trim().length > 0
  );
}

function collectJobs(entries: unknown[]): WorkingNomadsJob[] {
  const byKey = new Map<string, WorkingNomadsJob>();
  for (const entry of entries) {
    if (!isWorkingNomadsJob(entry)) continue;
    const key = dedupeKey(entry.url);
    if (!byKey.has(key)) byKey.set(key, entry);
  }
  return Array.from(byKey.values());
}

function dedupeKey(rawUrl: string): string {
  const url = rawUrl.trim();
  const numericId = numericIdFromUrl(url);
  return numericId ? `id:${numericId}` : `url:${url.toLowerCase()}`;
}

function numericIdFromUrl(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== "workingnomads.com" && !host.endsWith(".workingnomads.com")) return null;
  const match = url.pathname.match(/\/job\/go\/(\d+)\/?$/);
  return match ? match[1] : null;
}

/**
 * Compact stable identity for a listing from the numeric id in its
 * `/job/go/<id>/` URL; the raw URL is long enough to bloat the cron's legacy-id
 * lookup query strings. Non-numeric URLs fall back to a short content hash.
 */
function sourceKey(url: string): string {
  return (
    numericIdFromUrl(url) ??
    createHash("sha256").update(url.trim().toLowerCase()).digest("hex").slice(0, 16)
  );
}

function trimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : undefined;
}

function splitTags(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

function withBoardMetadata(description: string, category: unknown, tags: unknown): string {
  const body = stripHtml(description);
  const meta: string[] = [];
  const categoryName = trimmedString(category);
  if (categoryName) meta.push(`Category: ${categoryName}`);
  const tagList = splitTags(tags);
  if (tagList.length) meta.push(`Tags: ${tagList.join(", ")}`);
  if (!meta.length) return body;
  const block = meta.join("\n");
  return body ? `${body}\n\n${block}` : block;
}

function toIsoTimestamp(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? "" : new Date(ms).toISOString();
}
