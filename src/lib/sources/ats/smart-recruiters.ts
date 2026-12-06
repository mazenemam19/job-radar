import type { ATSConfig, FetcherResult, SRJob, SRDetail } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetch, safeFetchJson } from "./http";
import { processJobs, stripHtml, pLimit } from "./job-processing";

export async function fetchSmartRecruiters(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = `https://api.smartrecruiters.com/v1/companies/${c.slug}/postings`;
  const result = await safeFetchJson<{ content: SRJob[] }>(url, undefined, undefined, signal);

  if (!result.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: result.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const { content } = result.data;
  const rawCount = content.length;

  const detailedJobs = await pLimit(
    content.map((r) => async () => {
      const detailRes = await safeFetch(r.ref, undefined, undefined, signal);
      if (!detailRes || !detailRes.ok) return null;
      try {
        const detail = (await detailRes.json()) as SRDetail;
        return {
          id: `${mode}_sr_${c.slug}_${r.id}`,
          title: r.name,
          location: r.location.fullLocation ?? "",
          url: `https://jobs.smartrecruiters.com/${c.slug}/${r.id}`,
          postedAt: r.releasedDate,
          description: stripHtml(detail.jobAd?.sections?.jobDescription?.content || ""),
          employmentType: r.typeOfEmployment ?? r.employmentType ?? undefined,
          workplaceType: r.workplaceType ?? undefined,
        };
      } catch {
        return null;
      }
    }),
    5,
  );
  const processed = processJobs(
    detailedJobs.filter((j): j is NonNullable<typeof j> => j !== null),
    c,
    mode,
  );
  return { jobs: processed, rawCount, durationMs: Date.now() - t0, ok: true };
}
