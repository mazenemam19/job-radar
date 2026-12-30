import type { ATSConfig, ATSRawInput, FetcherResult, WorkableJob, WorkableDetail } from "@/types";
import type { JobMode } from "@/lib/types";
import { processJobs, stripHtml, pLimit } from "./job-processing";
import { parseRetryAfterMs, parseJsonBody } from "./http";
import { recordAtsCacheHitDetail, recordAtsRequestAttempt } from "./request-telemetry";
import {
  trackDomainRequest,
  isWorkableBlocked,
  getWorkableBudget,
  getWorkableUsed,
  incrementWorkableUsed,
  markWorkable429,
} from "./run-state";
import { getKnownWorkableDescription } from "./known-jobs";
import { canonicalPostingId } from "@/lib/canonical-posting-id";

export const WORKABLE_LANE_COUNT = 2;
const workableLanes: Promise<unknown>[] = Array.from({ length: WORKABLE_LANE_COUNT }, () =>
  Promise.resolve(),
);
let nextLane = 0;
const WORKABLE_STAGGER_MS = [1500, 2000, 3000];
const WORKABLE_MAX_429_RETRIES = 3;
const WORKABLE_BACKOFF_CAP_MS = 30_000;
const WORKABLE_MAX_TOTAL_FETCH_MS = 90_000;

function queueWorkable<T>(fn: () => Promise<T>): Promise<T> {
  const lane = nextLane;
  nextLane = (nextLane + 1) % WORKABLE_LANE_COUNT;
  const stagger = WORKABLE_STAGGER_MS[Math.floor(Math.random() * WORKABLE_STAGGER_MS.length)];
  const result = workableLanes[lane]
    .then(() => new Promise((r) => setTimeout(r, stagger)))
    .then(fn);
  workableLanes[lane] = result.catch(() => {});
  return result;
}

function combinedSignal(timeout: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeout);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function waitFor(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Queued, retried fetch for any apply.workable.com URL (list or detail). */
async function fetchWorkableUrl(
  url: string,
  slug: string,
  signal: AbortSignal | undefined,
  kind: "list" | "detail",
): Promise<Response | null> {
  trackDomainRequest(url);
  const t0 = Date.now();
  const doFetch = () =>
    fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
      signal: combinedSignal(30_000, signal),
    }).catch(() => null);

  for (let attempt = 0; attempt <= WORKABLE_MAX_429_RETRIES; attempt++) {
    if (signal?.aborted) return null;
    if (Date.now() - t0 >= WORKABLE_MAX_TOTAL_FETCH_MS) {
      console.error(
        `[workable] ${slug}: giving up before attempt ${attempt} — total-time ceiling (${WORKABLE_MAX_TOTAL_FETCH_MS}ms) reached`,
      );
      return null;
    }

    let attemptDurationMs = 0;
    const res = await queueWorkable(async () => {
      const attemptStarted = Date.now();
      const response = await doFetch();
      attemptDurationMs = Date.now() - attemptStarted;
      return response;
    });
    recordAtsRequestAttempt({
      url,
      kind,
      initial: attempt === 0,
      retriedAfter429: attempt > 0,
      status: res?.status ?? null,
      aborted: signal?.aborted === true,
      durationMs: attemptDurationMs,
    });
    const elapsed = Date.now() - t0;

    if (!res) {
      console.error(
        `[workable] ${slug}: attempt ${attempt} network error/timeout after ${elapsed}ms`,
      );
      return null;
    }
    if (res.status !== 429) {
      console.log(`[workable] ${slug}: attempt ${attempt} -> ${res.status} (${elapsed}ms elapsed)`);
      return res;
    }
    if (attempt === WORKABLE_MAX_429_RETRIES) {
      console.warn(`[workable] ${slug}: exhausted retries on 429, marking blocked`);
      markWorkable429(slug);
      return res;
    }

    console.warn(
      `[workable] ${slug}: attempt ${attempt} -> 429, backing off (${elapsed}ms elapsed)`,
    );
    const backoffMs = parseRetryAfterMs(res) ?? 1000 * 2 ** (attempt + 1);
    const cappedBackoff = Math.min(Math.max(backoffMs, 500), WORKABLE_BACKOFF_CAP_MS);

    if (elapsed + cappedBackoff >= WORKABLE_MAX_TOTAL_FETCH_MS) {
      console.error(
        `[workable] ${slug}: backoff would exceed total-time ceiling — returning last 429 after ${elapsed}ms instead of waiting`,
      );
      markWorkable429(slug);
      return res;
    }
    if (!(await waitFor(cappedBackoff, signal))) return null;
  }
  return null;
}

/**
 * Parses a job's detail-page response into a description, falling back to
 * the list-call description when the detail fetch failed or its body
 * wasn't the expected shape. `detailFailed` lets the caller tally
 * dead/removed detail links into a warning instead of the failure silently
 * disappearing into the fallback. `failureReason` splits that tally:
 * fetchWorkableUrl returns the final 429 Response itself (not null) once
 * retries exhaust, and a rate-limit casualty is a different signal from a
 * stale board link (404/410), so callers must tell them apart.
 */
async function resolveJobDescription(
  dr: Response | null,
  fallbackDesc: string,
): Promise<{
  description: string;
  detailFailed: boolean;
  failureReason?: "rate-limited" | "dead-link";
}> {
  if (!dr) return { description: fallbackDesc, detailFailed: false };
  if (!dr.ok)
    return {
      description: fallbackDesc,
      detailFailed: true,
      failureReason: dr.status === 429 ? "rate-limited" : "dead-link",
    };
  try {
    const detail = (await dr.json()) as WorkableDetail;
    return {
      description: stripHtml(detail.full_description || detail.description || fallbackDesc),
      detailFailed: false,
    };
  } catch {
    return { description: fallbackDesc, detailFailed: true, failureReason: "dead-link" };
  }
}

/**
 * Builds the "N/M job detail fetches failed" warning, distinguishing a
 * genuine dead/removed link (404/410, real board churn) from a 429 that
 * exhausted retries (recovers on its own once the slug's cooldown clears) —
 * see resolveJobDescription for where that distinction comes from.
 */
function detailFailureWarning(failures: number, rateLimited: number, totalJobs: number): string {
  const prefix = `${failures}/${totalJobs} job detail fetches failed`;
  const suffix = "— used list description as fallback";
  if (rateLimited === failures)
    return `${prefix} (rate-limited — 429 after retries exhausted) ${suffix}`;
  if (rateLimited === 0) return `${prefix} (dead/removed links) ${suffix}`;
  return `${prefix} (${rateLimited} rate-limited, ${failures - rateLimited} dead/removed links) ${suffix}`;
}

export async function fetchWorkable(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  if (isWorkableBlocked(c.slug))
    return {
      jobs: [],
      rawCount: 0,
      error: "Blocked (Cooldown)",
      durationMs: Date.now() - t0,
      ok: false,
    };

  const budget = getWorkableBudget();
  const limit = budget[mode as JobMode];
  const used = getWorkableUsed(mode);
  if (used >= limit)
    return {
      jobs: [],
      rawCount: 0,
      error: "Budget Exceeded",
      durationMs: Date.now() - t0,
      ok: false,
    };
  incrementWorkableUsed(mode);

  const listUrl = `https://apply.workable.com/api/v1/widget/accounts/${c.slug}?details=true`;
  const res = await fetchWorkableUrl(listUrl, c.slug, signal, "list");
  const parsed = await parseJsonBody<{ jobs?: WorkableJob[] }>(res);

  if (!parsed.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: parsed.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const rawJobs = parsed.data.jobs || [];
  const rawCount = rawJobs.length;
  const jobs = rawJobs;
  let detailFailures = 0;
  let rateLimitedFailures = 0;
  const withDesc = await pLimit(
    jobs.map((r) => async () => {
      const id = `${mode}_workable_${c.slug}_${r.shortcode}`;
      const known = getKnownWorkableDescription(canonicalPostingId(c.ats, id, r.url));
      let description: string;
      if (known !== undefined) {
        recordAtsCacheHitDetail();
        description = known;
      } else {
        const detailUrl = `https://apply.workable.com/api/v1/widget/accounts/${c.slug}/jobs/${r.shortcode}`;
        const dr = isWorkableBlocked(c.slug)
          ? null
          : await fetchWorkableUrl(detailUrl, c.slug, signal, "detail");
        const resolved = await resolveJobDescription(dr, stripHtml(r.description || ""));
        description = resolved.description;
        if (resolved.detailFailed) {
          detailFailures += 1;
          if (resolved.failureReason === "rate-limited") rateLimitedFailures += 1;
        }
      }
      return {
        id,
        title: r.title,
        location: r.city ?? "",
        url: r.url,
        postedAt: r.published_on,
        description,
        employmentType: r.employment_type ?? undefined,
        workplaceType: r.workplace ?? undefined,
      };
    }),
    5,
  );
  const processed = processJobs(withDesc.filter(Boolean) as ATSRawInput[], c, mode);
  const warnings =
    detailFailures > 0
      ? [detailFailureWarning(detailFailures, rateLimitedFailures, jobs.length)]
      : undefined;

  return { jobs: processed, rawCount, warnings, durationMs: Date.now() - t0, ok: true };
}
