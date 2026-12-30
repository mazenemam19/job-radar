import { trackDomainRequest } from "./run-state";
import { recordAtsRequestAttempt } from "./request-telemetry";

export const HOST_LANE_COUNT = 2;
const hostLanes = new Map<string, Promise<unknown>[]>();
const hostNextLane = new Map<string, number>();
const HOST_STAGGER_MS = [200, 400, 600];
const MAX_429_RETRIES = 3;
const RETRY_BACKOFF_CAP_MS = 30_000;
const MAX_TOTAL_FETCH_MS = 90_000;

function queueByHost<T>(host: string, fn: () => Promise<T>): Promise<T> {
  if (!hostLanes.has(host)) {
    hostLanes.set(
      host,
      Array.from({ length: HOST_LANE_COUNT }, () => Promise.resolve()),
    );
    hostNextLane.set(host, 0);
  }
  const lanes = hostLanes.get(host)!;
  const lane = hostNextLane.get(host)!;
  hostNextLane.set(host, (lane + 1) % HOST_LANE_COUNT);

  const stagger = HOST_STAGGER_MS[Math.floor(Math.random() * HOST_STAGGER_MS.length)];
  const result = lanes[lane].then(() => new Promise((r) => setTimeout(r, stagger))).then(fn);
  lanes[lane] = result.catch(() => {});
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

/** Reads Retry-After (seconds or HTTP date) into a millisecond delay, if present. */
export function parseRetryAfterMs(res: Response): number | null {
  const header = res.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (!Number.isNaN(seconds)) return seconds * 1000;
  const dateMs = Date.parse(header);
  return Number.isNaN(dateMs) ? null : dateMs - Date.now();
}

/** Increased timeout to 45s to avoid AbortErrors under load */
export async function safeFetch(
  url: string,
  timeout = 45_000,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response | null> {
  trackDomainRequest(url);
  const t0 = Date.now();

  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    host = "unknown";
  }

  const doFetch = () =>
    fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        ...extraHeaders,
      },
      signal: combinedSignal(timeout, signal),
    }).catch(() => null);

  for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt++) {
    if (signal?.aborted) return null;
    if (Date.now() - t0 >= MAX_TOTAL_FETCH_MS) {
      console.error(
        `[safeFetch] ${host}: giving up before attempt ${attempt} — total-time ceiling (${MAX_TOTAL_FETCH_MS}ms) reached`,
      );
      return null;
    }

    let attemptDurationMs = 0;
    const res = await queueByHost(host, async () => {
      const attemptStarted = Date.now();
      const response = await doFetch();
      attemptDurationMs = Date.now() - attemptStarted;
      return response;
    });
    recordAtsRequestAttempt({
      url,
      initial: attempt === 0,
      retriedAfter429: attempt > 0,
      status: res?.status ?? null,
      aborted: signal?.aborted === true,
      durationMs: attemptDurationMs,
    });
    const elapsed = Date.now() - t0;

    if (!res) {
      console.error(
        `[safeFetch] ${host}: attempt ${attempt} network error/timeout after ${elapsed}ms`,
      );
      return null;
    }
    if (res.status !== 429 || attempt === MAX_429_RETRIES) {
      console.log(
        `[safeFetch] ${host}: attempt ${attempt} -> ${res.status} (${elapsed}ms elapsed)`,
      );
      return res;
    }

    console.warn(
      `[safeFetch] ${host}: attempt ${attempt} -> 429, backing off (${elapsed}ms elapsed)`,
    );
    const backoffMs = parseRetryAfterMs(res) ?? 1000 * 2 ** (attempt + 1);
    const cappedBackoff = Math.min(Math.max(backoffMs, 500), RETRY_BACKOFF_CAP_MS);

    if (elapsed + cappedBackoff >= MAX_TOTAL_FETCH_MS) {
      console.error(
        `[safeFetch] ${host}: backoff would exceed total-time ceiling — returning last 429 after ${elapsed}ms instead of waiting`,
      );
      return res;
    }
    if (!(await waitFor(cappedBackoff, signal))) return null;
  }
  return null;
}

/**
 * Turns a Response (or null, for a failed fetch) into one result type, so
 * callers can't repeat the same three failure modes inconsistently: no
 * response, a non-2xx status, and a 2xx status whose body still isn't JSON
 * (a bot-challenge or WAF page served with HTTP 200 satisfies `res.ok` but
 * crashes `res.json()`). Checking content-type before parsing catches that
 * third case explicitly instead of it surfacing as an ambiguous parse-error
 * further down.
 *
 * Split out from safeFetchJson so callers with their own queued/retried
 * fetch (e.g. workable.ts's fetchWorkableUrl) can reuse this parsing step
 * on a Response they already have, instead of duplicating it.
 */
export async function parseJsonBody<T>(
  res: Response | null,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  if (!res) return { ok: false, error: "Network/Timeout" };
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };

  const contentType = res.headers.get("content-type") ?? "";
  const text = await res.text();
  const mimeType = contentType.split(";")[0].trim().toLowerCase();
  const isJson = mimeType === "application/json" || mimeType.endsWith("+json");
  if (!isJson) {
    return {
      ok: false,
      error:
        `Non-JSON response (content-type: "${contentType || "none"}") — ` +
        `first 120 chars: ${text.slice(0, 120).replace(/\s+/g, " ")}`,
    };
  }
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch (e) {
    return { ok: false, error: `Parse Error: ${e}` };
  }
}

/** safeFetch + parseJsonBody in one call, for callers with no queueing of their own. */
export async function safeFetchJson<T>(
  url: string,
  timeout?: number,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const res = await safeFetch(url, timeout, extraHeaders, signal);
  return parseJsonBody<T>(res);
}
