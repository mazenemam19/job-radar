import type { ATSConfig, ATSRawInput, FetcherResult, BambooJob, BambooDetail } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetch, safeFetchJson } from "./http";
import { processJobs, stripHtml, pLimit } from "./job-processing";

export async function fetchBambooHR(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = `https://${c.slug}.bamboohr.com/careers/list`;
  const result = await safeFetchJson<{ result?: BambooJob[] }>(url, undefined, undefined, signal);

  if (!result.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: result.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const jobs = result.data.result ?? [];
  const rawCount = jobs.length;
  const withDesc = await pLimit(
    jobs.map((r) => async () => {
      let description = "";
      const detailUrl = `https://${c.slug}.bamboohr.com/careers/${r.id}/detail`;
      const dr = await safeFetch(detailUrl, undefined, undefined, signal);
      if (dr && dr.ok) {
        try {
          const detail = (await dr.json()) as BambooDetail;
          description = stripHtml(detail.result?.jobOpening?.description ?? "");
        } catch {}
      }
      return {
        id: `${mode}_bamboohr_${c.slug}_${r.id}`,
        title: r.jobOpeningName,
        location: [r.city, r.country].filter(Boolean).join(", "),
        url: `https://${c.slug}.bamboohr.com/careers/${r.id}`,
        postedAt: r.datePosted,
        description,
        employmentType: r.employmentType ?? r.employmentStatus ?? undefined,
      };
    }),
    5,
  );
  const processed = processJobs(withDesc.filter(Boolean) as ATSRawInput[], c, mode);
  return { jobs: processed, rawCount, durationMs: Date.now() - t0, ok: true };
}
