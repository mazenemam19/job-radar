import { afterEach, beforeEach, vi } from "vitest";
import type { ATSConfig } from "@/types";
import { baseCompany, listing } from "./smart-recruiters-fixtures";
import { REUSE_NOW, isoOffset, knownKey, type KnownRow } from "./smart-recruiters-reuse-helpers";

export const PAGE_LIMIT = 100;
export const MAX_LIST_PAGES = 100;

export function setupPagingTestLifecycle(onBeforeEach?: () => void): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(REUSE_NOW);
    delete process.env.SMARTRECRUITERS_REUSE_DISABLED;
    delete process.env.SMARTRECRUITERS_PAGING_DISABLED;
    onBeforeEach?.();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    delete process.env.SMARTRECRUITERS_REUSE_DISABLED;
    delete process.env.SMARTRECRUITERS_PAGING_DISABLED;
  });
}

export function itemsFor(total: number) {
  return Array.from({ length: total }, (_, index) => listing(`job-${index}`));
}

export function freshKnownRows(total: number, prefix = "job"): KnownRow[] {
  const hydratedAt = isoOffset(-60 * 60 * 1000);
  return Array.from({ length: total }, (_, index) => ({
    id: knownKey(`${prefix}-${index}`),
    description: `Known description ${index}`,
    description_hydrated_at: hydratedAt,
  }));
}

export async function runFetchLong(
  fetchMock: ReturnType<typeof vi.fn>,
  signal?: AbortSignal,
  company: ATSConfig = baseCompany,
) {
  vi.stubGlobal("fetch", fetchMock);
  const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
  const pending = fetchSmartRecruiters({ ...company }, "global", signal);
  await vi.advanceTimersByTimeAsync(300_000);
  return pending;
}

export function listUrlsOf(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls
    .map((call) => String(call[0]))
    .filter((url) => !url.includes("/postings/"));
}

export function queryOffsets(urls: string[]): string[] {
  return urls.map((url) => new URL(url).searchParams.get("offset") ?? "");
}
