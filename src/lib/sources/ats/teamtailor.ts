import type { ATSConfig, FetcherResult, Job, TeamtailorFeedItem, TeamtailorJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

/** `_jobposting.jobLocation` on a JSON Feed item is either a plain string
 * or a schema.org PostalAddress-shaped object. */
function feedLocation(item: TeamtailorFeedItem): string {
  const loc = item._jobposting?.jobLocation;
  if (typeof loc === "string") return loc;
  const locality = loc?.address?.addressLocality;
  const country = loc?.address?.addressCountry;
  return [locality, country].filter(Boolean).join(", ");
}

function okResult(jobs: Job[], rawCount: number, t0: number): FetcherResult {
  return { jobs, rawCount, durationMs: Date.now() - t0, ok: true };
}

export async function fetchTeamtailor(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const publicUrl = `https://${c.slug}.teamtailor.com/jobs.json`;
  const result = await safeFetchJson<{ data?: TeamtailorJob[]; items?: TeamtailorFeedItem[] }>(
    publicUrl,
    30_000,
    { Accept: "application/json" },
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

  if (Array.isArray(result.data.data)) {
    const jobs = result.data.data;
    const processed = processJobs(
      jobs.map((r) => ({
        id: `${mode}_tt_${c.slug}_${r.id}`,
        title: r.attributes.title,
        location: r.attributes["location-name"] ?? "",
        url: r.attributes["external-url"] || `https://${c.slug}.teamtailor.com/jobs/${r.id}`,
        postedAt: r.attributes["published-at"],
        description: stripHtml(r.attributes["body-html"] || ""),
      })),
      c,
      mode,
    );
    return okResult(processed, jobs.length, t0);
  }

  if (Array.isArray(result.data.items)) {
    const jobs = result.data.items;
    const processed = processJobs(
      jobs.map((r) => ({
        id: `${mode}_tt_${c.slug}_${r.id}`,
        title: r.title ?? "Untitled",
        location: feedLocation(r),
        url: r.url || `https://${c.slug}.teamtailor.com/jobs/${r.id}`,
        postedAt: r.date_published ?? "",
        description: stripHtml(r.content_html || ""),
        employmentType: r._jobposting?.employmentType ?? undefined,
      })),
      c,
      mode,
    );
    return okResult(processed, jobs.length, t0);
  }

  return {
    jobs: [],
    rawCount: 0,
    error: "Unexpected response shape: missing `data` or `items` array",
    durationMs: Date.now() - t0,
    ok: false,
  };
}
