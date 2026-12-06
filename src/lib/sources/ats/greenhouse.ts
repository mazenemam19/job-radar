import type { ATSConfig, FetcherResult, GreenhouseJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { processJobs, stripHtml } from "./job-processing";

export async function fetchGreenhouse(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = `https://boards-api.greenhouse.io/v1/boards/${c.slug}/jobs?content=true`;
  const result = await safeFetchJson<{ jobs: GreenhouseJob[] }>(url, undefined, undefined, signal);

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
    jobs.map((r) => {
      const hasRemoteOffice = (r.offices || []).some((office) => /^remote$/i.test(office.name));
      const officeNames = (r.offices || [])
        .map((o) => o.name)
        .filter((n) => n && !/^remote$/i.test(n))
        .join(", ");
      const location = r.location?.name || officeNames || (hasRemoteOffice ? "Remote" : "");

      return {
        id: `${mode}_gh_${c.slug}_${r.id}`,
        title: r.title,
        location,
        url: r.absolute_url,
        postedAt: r.updated_at,
        description: stripHtml(r.content || ""),
        employmentType: r.employment_type ?? undefined,
        workplaceType: hasRemoteOffice ? "remote" : undefined,
      };
    }),
    c,
    mode,
  );
  return { jobs: processed, rawCount, durationMs: Date.now() - t0, ok: true };
}
