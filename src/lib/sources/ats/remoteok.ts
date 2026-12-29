import type { ATSConfig, FetcherResult, RemoteOkFeedNotice, RemoteOkJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

/**
 * RemoteOK is a job board rather than a per-company ATS: one catalog row
 * dispatches the whole public feed, each listing's own company becomes the
 * job's `company`, and `source_name` stays "RemoteOK" — the source mention
 * the feed's API terms require, alongside the listing URL linking back to
 * RemoteOK (both satisfied by the stored `url` and the catalog row name).
 *
 * The feed is a JSON array whose first element is the legal-notice object
 * (`last_updated`, `legal`); only entries carrying a `position` are
 * listings, so the notice is filtered out before processing.
 *
 * Rate policy: the payload's notice states no numeric limit; the cron's
 * twice-daily single fetch is conservative. The same notice forbids RemoteOK
 * logo use without written permission, which this integration honours —
 * `company_logo`/`logo` fields are not ingested.
 *
 * Coverage caveat: the free feed returns the ~100 most recent listings (as
 * of 2026-12). `location` values are region strings ("US Only", "Europe", …)
 * or empty, handled by the existing normalizer's region guards; a listing
 * without a location stays unresolved rather than guessed.
 */
export async function fetchRemoteOk(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = "https://remoteok.com/api";
  const result = await safeFetchJson<Array<RemoteOkJob | RemoteOkFeedNotice>>(
    url,
    undefined,
    undefined,
    signal,
  );

  if (!result.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: result.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const jobs = result.data.filter(isRemoteOkJob);
  const rawCount = jobs.length;
  const processed = processJobs(
    jobs.map((r) => ({
      id: `${mode}_remoteok_${r.id}`,
      title: r.position,
      company: r.company,
      location: r.location?.trim() ?? "",
      url: r.url || r.apply_url || "",
      postedAt: r.date,
      description: withTags(r.description, r.tags),
      // The board lists remote roles only; `location` carries the geographic
      // restriction, not the arrangement.
      workplaceType: "remote",
    })),
    c,
    mode,
  );
  return { jobs: processed, rawCount, durationMs: Date.now() - t0, ok: true };
}

function isRemoteOkJob(entry: RemoteOkJob | RemoteOkFeedNotice): entry is RemoteOkJob {
  return "position" in entry && typeof entry.position === "string" && Boolean(entry.position);
}

function withTags(description: string, tags: string[] | undefined): string {
  const body = stripHtml(description);
  if (!tags?.length) return body;
  return `${body}\n\nTags: ${tags.join(", ")}`;
}
