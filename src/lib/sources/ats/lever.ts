import type { ATSConfig, FetcherResult, LeverJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

export async function fetchLever(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = `https://api.lever.co/v0/postings/${c.slug}?mode=json`;
  const result = await safeFetchJson<LeverJob[]>(url, undefined, undefined, signal);

  if (!result.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: result.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const jobs = result.data;
  const rawCount = jobs.length;
  const processed = processJobs(
    jobs.map((r) => {
      const description = [
        r.description,
        r.descriptionBody,
        r.opening,
        ...(r.lists || []).flatMap((section) => [section.text, section.content]),
        r.additional,
      ]
        .filter((part): part is string => Boolean(part))
        .join("\n");

      return {
        id: `${mode}_lever_${c.slug}_${r.id}`,
        title: r.text,
        location: r.categories?.location ?? "",
        url: r.hostedUrl,
        postedAt: new Date(r.createdAt).toISOString(),
        description: stripHtml(description),
        employmentType: r.categories?.commitment ?? undefined,
      };
    }),
    c,
    mode,
  );
  return { jobs: processed, rawCount, durationMs: Date.now() - t0, ok: true };
}
