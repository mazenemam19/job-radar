import type { ATSConfig, FetcherResult, GreenhouseJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { locationHasNoPlaceContent } from "@/lib/job-normalization";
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

      return {
        id: `${mode}_gh_${c.slug}_${r.id}`,
        title: r.title,
        location: pickLocation(r.location?.name?.trim() ?? "", officeNames, hasRemoteOffice),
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

function pickLocation(locationName: string, officeNames: string, hasRemoteOffice: boolean): string {
  // Arrangement-only or placeholder location names ("In-Office", "N/A")
  // carry no place information; the office names are the better source
  // location when present (issue #137).
  const withPlaceContent = (value: string) => (locationHasNoPlaceContent(value) ? "" : value);
  return (
    withPlaceContent(locationName) ||
    withPlaceContent(officeNames) ||
    (hasRemoteOffice ? "Remote" : "")
  );
}
