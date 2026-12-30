import { describe, it, expect, vi } from "vitest";
import { ADVANCE_MS, jsonResponse, listing, liveShapedDetail } from "./smart-recruiters-fixtures";
import {
  MAX_LIST_PAGES,
  PAGE_LIMIT,
  itemsFor,
  runFetchLong,
  setupPagingTestLifecycle,
} from "./smart-recruiters-paging-helpers";
import { isoOffset, knownKey, seedKnown } from "./smart-recruiters-reuse-helpers";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

setupPagingTestLifecycle(() => mockDb.from.mockReset());

describe("SmartRecruiters list safety: malformed pages and aborts", () => {
  it.each([
    [
      "missing required ListResult field",
      (items: unknown[]) =>
        jsonResponse({
          content: items.slice(100, 200),
          totalFound: 200,
          offset: 100,
        }),
    ],
    [
      "malformed item",
      (items: unknown[]) =>
        jsonResponse({
          content: items.slice(100, 200).map((item, index) =>
            index === 0
              ? {
                  ...(item as Record<string, unknown>),
                  ref: undefined,
                }
              : item,
          ),
          totalFound: 200,
          limit: PAGE_LIMIT,
          offset: 100,
        }),
    ],
  ] as const)("aborts on malformed later pages: %s", async (_name, makeSecondPage) => {
    const items = itemsFor(200);
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        const offset = Number(new URL(url).searchParams.get("offset"));
        if (offset === 0) {
          return Promise.resolve(
            jsonResponse({
              content: items.slice(0, 100),
              totalFound: 200,
              limit: PAGE_LIMIT,
              offset: 0,
            }),
          );
        }
        return Promise.resolve(makeSecondPage(items));
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toContain(
      "Invalid SmartRecruiters list response shape at page 2 (offset=100)",
    );
    expect(detailCalls).toEqual([]);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=200 pages=2 state=partial reason=malformed-page",
    );
  });

  it("aborts when a page overshoots totalFound", async () => {
    const items = itemsFor(100);
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        return Promise.resolve(
          jsonResponse({ content: items, totalFound: 50, limit: PAGE_LIMIT, offset: 0 }),
        );
      }
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("beyond totalFound=50");
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=50 pages=1 state=partial reason=page-overshoot",
    );
  });

  it("aborts between pages when the signal is aborted without leaking further requests", async () => {
    const items = itemsFor(100);
    const controller = new AbortController();
    const listUrls: string[] = [];
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        controller.abort();
        return Promise.resolve(
          jsonResponse({ content: items, totalFound: 300, limit: PAGE_LIMIT, offset: 0 }),
        );
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock, controller.signal);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toContain("list walk aborted at page 2 (offset=100");
    expect(detailCalls).toEqual([]);
    expect(listUrls).toHaveLength(1);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=300 pages=1 state=partial reason=aborted",
    );
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("classifies an in-flight aborted list request as aborted without further requests", async () => {
    const controller = new AbortController();
    const listUrls: string[] = [];
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        controller.abort();
        return Promise.reject(new Error("aborted"));
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock, controller.signal);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toBe("Network/Timeout");
    expect(detailCalls).toEqual([]);
    expect(listUrls).toHaveLength(1);
    expect(result.warnings?.[0]).toContain(
      "listed=0 returned=0 total=0 pages=1 state=partial reason=aborted",
    );
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("SmartRecruiters list safety: cap and enumeration failure", () => {
  it("stops at the list page cap instead of starting unbounded work", async () => {
    const totalFound = MAX_LIST_PAGES * PAGE_LIMIT + 1;
    const listUrls: string[] = [];
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        const offset = Number(new URL(url).searchParams.get("offset"));
        const content = Array.from({ length: PAGE_LIMIT }, (_, index) =>
          listing(`job-${offset + index}`),
        );
        return Promise.resolve(jsonResponse({ content, totalFound, limit: PAGE_LIMIT, offset }));
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toContain(`page cap ${MAX_LIST_PAGES}`);
    expect(detailCalls).toEqual([]);
    expect(listUrls).toHaveLength(MAX_LIST_PAGES);
    expect(result.warnings?.[0]).toContain(
      `listed=10000 returned=10000 total=${totalFound} pages=${MAX_LIST_PAGES} state=partial reason=page-cap`,
    );
  });

  it("keeps list enumeration failure distinct from hydration failure and retains prior known data", async () => {
    const oldAt = isoOffset(-60 * 60 * 1000);
    await seedKnown(mockDb, [
      {
        id: knownKey("job-0"),
        description: "Keep me through list failure",
        description_hydrated_at: oldAt,
      },
    ]);
    const items = itemsFor(100);
    const detailCalls: string[] = [];
    const listUrls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        const offset = Number(new URL(url).searchParams.get("offset"));
        if (offset === 0) {
          return Promise.resolve(
            jsonResponse({
              content: items,
              totalFound: 300,
              limit: PAGE_LIMIT,
              offset: 0,
            }),
          );
        }
        return Promise.resolve(jsonResponse({ error: "boom" }, 500));
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toBe("SmartRecruiters list page 2 (offset=100) failed: HTTP 500");
    expect(result.error).not.toContain("hydration failed for all");
    expect(detailCalls).toEqual([]);
    expect(listUrls).toHaveLength(2);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=300 pages=2 state=partial reason=http",
    );
    const { getKnownSmartRecruitersJob } = await import("../sources/ats/known-jobs");
    expect(getKnownSmartRecruitersJob(knownKey("job-0"))).toEqual({
      description: "Keep me through list failure",
      hydratedAt: oldAt,
    });
  });
});
