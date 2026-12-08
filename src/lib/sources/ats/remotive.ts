import type { ATSConfig, FetcherResult, RemotiveJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

/**
 * Remotive is a job board rather than a per-company ATS: one catalog row
 * dispatches the whole public board, each listing's own company becomes the
 * job's `company`, and `source_name` stays "Remotive" — the source mention
 * the board's API terms require, alongside the listing URL linking back to
 * Remotive (both satisfied by the stored `url` and the catalog row name).
 *
 * Source-stated rate policy (remotive.com/api-documentation): a couple of
 * requests per day, max 4, with more than 2 per minute blocked. The cron's
 * twice-daily single fetch sits comfortably inside that. The feed lags ~24h
 * by design (attribution window), so `posted_at` reflects the board's
 * publication time, not the live posting time.
 *
 * Coverage caveat: the public endpoint exposes only the source's free-tier
 * window (~15 most recent listings per request as of 2026-12; the `limit`
 * parameter is ignored). The full board sits behind the source's private
 * paid API, which is out of scope.
 *
 * ToS clauses beyond the two this integration satisfies (link-back via the
 * stored listing URL, attribution via `source_name`) are also respected by
 * construction: Job Radar is an authenticated personal dashboard, not one of
 * the third-party aggregators the notice names (Jooble, Neuvoo, Google Jobs,
 * LinkedIn Jobs), and it never displays these listings behind a signup or
 * email-capture wall. A remaining source limit worth knowing: multi-region
 * restriction strings pin to their longest matching country, so a listing
 * open across several countries resolves to one of them.
 */
export async function fetchRemotive(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = "https://remotive.com/api/remote-jobs";
  const result = await safeFetchJson<{ jobs: RemotiveJob[] }>(url, undefined, undefined, signal);

  if (!result.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: result.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const { jobs } = result.data;
  const rawCount = jobs.length;
  const processed = processJobs(
    jobs.map((r) => ({
      id: `${mode}_remotive_${r.id}`,
      title: r.title,
      company: r.company_name,
      location: r.candidate_required_location?.trim() ?? "",
      url: r.url,
      postedAt: r.publication_date,
      description: withSkillTags(r.description, r.tags),
      // The feed uses underscore-form tokens ("full_time"); the employment
      // patterns match space/hyphen forms, so normalize before inferring.
      employmentType: r.job_type?.replace(/_/g, " ") ?? undefined,
      // The board lists remote roles only; candidate_required_location
      // carries the geographic restriction, not the arrangement.
      workplaceType: "remote",
    })),
    c,
    mode,
  );
  return { jobs: processed, rawCount, durationMs: Date.now() - t0, ok: true };
}

function withSkillTags(description: string, tags: string[] | undefined): string {
  const body = stripHtml(description);
  if (!tags?.length) return body;
  return `${body}\n\nSkills: ${tags.join(", ")}`;
}
