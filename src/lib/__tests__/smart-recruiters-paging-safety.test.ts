import { describe, it, expect, vi } from "vitest";
import { ADVANCE_MS, jsonResponse, liveShapedDetail } from "./smart-recruiters-fixtures";
import {
  PAGE_LIMIT,
  itemsFor,
  runFetchLong,
  setupPagingTestLifecycle,
} from "./smart-recruiters-paging-helpers";

setupPagingTestLifecycle();

describe("SmartRecruiters list safety: empty and no-progress pages", () => {
  it("aborts on an empty page before expected end without hydration or leaked requests", async () => {
    const items = itemsFor(100);
    const listUrls: string[] = [];
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        const offset = Number(new URL(url).searchParams.get("offset"));
        return Promise.resolve(
          jsonResponse({
            content: offset === 0 ? items : [],
            totalFound: 250,
            limit: PAGE_LIMIT,
            offset,
          }),
        );
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("empty page");
    expect(detailCalls).toEqual([]);
    expect(listUrls).toHaveLength(2);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=250 pages=2 state=partial reason=empty-page",
    );
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts when a page adds no new postings before expected end", async () => {
    const items = itemsFor(100);
    const listUrls: string[] = [];
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        const offset = Number(new URL(url).searchParams.get("offset"));
        return Promise.resolve(
          jsonResponse({ content: items, totalFound: 300, limit: PAGE_LIMIT, offset }),
        );
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toContain("added no new postings");
    expect(detailCalls).toEqual([]);
    expect(listUrls).toHaveLength(2);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=200 total=300 pages=2 state=partial reason=no-progress",
    );
  });
});

describe("SmartRecruiters list safety: cursors and changing totals", () => {
  it("aborts on a duplicate or non-advancing cursor", async () => {
    const items = itemsFor(200);
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        const requestedOffset = Number(new URL(url).searchParams.get("offset"));
        const offset = 0;
        const content = requestedOffset === 0 ? items.slice(0, 100) : items.slice(100, 200);
        return Promise.resolve(
          jsonResponse({ content, totalFound: 200, limit: PAGE_LIMIT, offset }),
        );
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toContain("cursor mismatch");
    expect(result.error).toContain("requested offset 100, received 0");
    expect(detailCalls).toEqual([]);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=200 pages=2 state=partial reason=non-advancing-cursor",
    );
  });

  it("aborts on changing totalFound between pages", async () => {
    const items = itemsFor(200);
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        const offset = Number(new URL(url).searchParams.get("offset"));
        const content = offset === 0 ? items.slice(0, 100) : items.slice(100, 200);
        const totalFound = offset === 0 ? 200 : 201;
        return Promise.resolve(jsonResponse({ content, totalFound, limit: PAGE_LIMIT, offset }));
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toContain("totalFound changed from 200 to 201");
    expect(detailCalls).toEqual([]);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=200 pages=2 state=partial reason=changing-total",
    );
  });
});
