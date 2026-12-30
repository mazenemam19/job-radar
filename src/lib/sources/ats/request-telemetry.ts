import { AsyncLocalStorage } from "node:async_hooks";

export type AtsRequestKind = "list" | "page" | "detail";

type AtsRequestStatusClass = "2xx" | "3xx" | "4xx" | "5xx" | "429" | "network" | "aborted";

export type AtsRequestStatusClassCounts = Record<AtsRequestStatusClass, number>;

export interface AtsRequestTelemetrySummary {
  requestAttempts: number;
  initialRequestCount: number;
  retryCount: number;
  retryAfter429Count: number;
  listRequestCount: number;
  pageRequestCount: number;
  detailRequestCount: number;
  cacheHitDetailCount: number;
  requestDurationMs: number;
  statusClassCounts: AtsRequestStatusClassCounts;
}

interface AtsRequestAttemptInput {
  url: string;
  kind?: AtsRequestKind;
  initial: boolean;
  retriedAfter429: boolean;
  status: number | null;
  aborted?: boolean;
  durationMs?: number;
}

export interface AtsRequestTelemetryCollector {
  recordAttempt(input: AtsRequestAttemptInput): void;
  recordCacheHitDetail(count?: number): void;
  summary(): AtsRequestTelemetrySummary;
}

const activeTelemetry = new AsyncLocalStorage<AtsRequestTelemetryCollector>();

function emptyStatusClassCounts(): AtsRequestStatusClassCounts {
  return { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, "429": 0, network: 0, aborted: 0 };
}

function statusClassFor(status: number | null, aborted: boolean): AtsRequestStatusClass {
  if (aborted) return "aborted";
  if (status === null || status <= 0) return "network";
  if (status === 429) return "429";
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 500) return "5xx";
  return "4xx";
}

function isDetailUrl(host: string, path: string): boolean {
  if (/^\/v1\/companies\/[^/]+\/postings\/[^/]+$/.test(path)) return true;
  if (host.endsWith(".bamboohr.com") && /^\/careers\/[^/]+\/detail$/.test(path)) return true;
  if (
    host === "apply.workable.com" &&
    /^\/api\/v1\/widget\/accounts\/[^/]+\/jobs\/[^/]+$/.test(path)
  ) {
    return true;
  }
  return false;
}

function classifyAtsRequestKind(url: string, override?: AtsRequestKind): AtsRequestKind {
  if (override) return override;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    const page = parsed.searchParams.get("page");
    if (page !== null && Number(page) > 1) return "page";
    if (parsed.searchParams.has("cursor")) return "page";
    const offset = parsed.searchParams.get("offset");
    if (offset !== null && Number(offset) > 0) return "page";
    if (isDetailUrl(host, path)) return "detail";
    return "list";
  } catch {
    return "list";
  }
}

export function createAtsRequestTelemetryCollector(): AtsRequestTelemetryCollector {
  const counts: AtsRequestTelemetrySummary = {
    requestAttempts: 0,
    initialRequestCount: 0,
    retryCount: 0,
    retryAfter429Count: 0,
    listRequestCount: 0,
    pageRequestCount: 0,
    detailRequestCount: 0,
    cacheHitDetailCount: 0,
    requestDurationMs: 0,
    statusClassCounts: emptyStatusClassCounts(),
  };

  function recordAttempt(input: AtsRequestAttemptInput): void {
    counts.requestAttempts += 1;
    if (input.initial) counts.initialRequestCount += 1;
    else counts.retryCount += 1;
    if (input.retriedAfter429) counts.retryAfter429Count += 1;

    const kind = classifyAtsRequestKind(input.url, input.kind);
    if (kind === "list") counts.listRequestCount += 1;
    else if (kind === "page") counts.pageRequestCount += 1;
    else counts.detailRequestCount += 1;

    const statusClass = statusClassFor(input.status, input.aborted === true);
    counts.statusClassCounts[statusClass] += 1;
    if (input.durationMs && input.durationMs > 0) {
      counts.requestDurationMs += Math.round(input.durationMs);
    }
  }

  function recordCacheHitDetail(count = 1): void {
    if (count > 0) counts.cacheHitDetailCount += count;
  }

  function summary(): AtsRequestTelemetrySummary {
    return { ...counts, statusClassCounts: { ...counts.statusClassCounts } };
  }

  return { recordAttempt, recordCacheHitDetail, summary };
}

export function runWithAtsRequestTelemetry<T>(
  collector: AtsRequestTelemetryCollector,
  fn: () => Promise<T>,
): Promise<T> {
  return activeTelemetry.run(collector, fn);
}

export function recordAtsRequestAttempt(input: AtsRequestAttemptInput): void {
  try {
    activeTelemetry.getStore()?.recordAttempt(input);
  } catch {
    return;
  }
}

export function recordAtsCacheHitDetail(count = 1): void {
  try {
    activeTelemetry.getStore()?.recordCacheHitDetail(count);
  } catch {
    return;
  }
}
