import { describe, it, expect, vi } from "vitest";
import { jsonResponse, liveShapedDetail, pagedListResponse } from "./smart-recruiters-fixtures";
import {
  PAGE_LIMIT,
  freshKnownRows,
  itemsFor,
  listUrlsOf,
  queryOffsets,
  runFetchLong,
  setupPagingTestLifecycle,
} from "./smart-recruiters-paging-helpers";
import { seedKnown } from "./smart-recruiters-reuse-helpers";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

setupPagingTestLifecycle(() => mockDb.from.mockReset());

describe("SmartRecruiters list walk boundaries", () => {
  it.each([100, 101, 200])(
    "walks exact boundary totalFound=%i with limit=100 and server offsets",
    async (total) => {
      await seedKnown(mockDb, freshKnownRows(total));
      const items = itemsFor(total);
      const detailCalls: string[] = [];
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (!url.includes("/postings/")) return Promise.resolve(pagedListResponse(items, url));
        detailCalls.push(url);
        return Promise.resolve(jsonResponse(liveShapedDetail()));
      });

      const result = await runFetchLong(fetchMock);
      const listUrls = listUrlsOf(fetchMock);
      const expectedPages = Math.ceil(total / PAGE_LIMIT);

      expect(result.ok).toBe(true);
      expect(detailCalls).toEqual([]);
      expect(result.jobs).toHaveLength(total);
      expect(listUrls).toHaveLength(expectedPages);
      for (const url of listUrls) {
        expect(new URL(url).searchParams.get("limit")).toBe("100");
      }
      expect(queryOffsets(listUrls)).toEqual(
        Array.from({ length: expectedPages }, (_, index) => String(index * PAGE_LIMIT)),
      );
      expect(result.warnings?.[0]).toContain(
        `listed=${total} returned=${total} total=${total} pages=${expectedPages} state=complete`,
      );
      expect(result.warnings?.[0]).toContain(
        `listed=${total} hydrated=0 staleFallback=0 failed=0 deferred=0 blankInvalid=0 cacheReused=${total}`,
      );
      expect(result.warnings?.[0]).toContain("detailRequests=0");
    },
  );

  it("advances by the server-confirmed page size when the server caps below requested limit", async () => {
    const total = 95;
    await seedKnown(mockDb, freshKnownRows(total));
    const items = itemsFor(total);
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        return Promise.resolve(pagedListResponse(items, url, { pageCap: 30 }));
      }
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);
    const listUrls = listUrlsOf(fetchMock);

    expect(result.ok).toBe(true);
    expect(listUrls).toHaveLength(4);
    for (const url of listUrls) {
      expect(new URL(url).searchParams.get("limit")).toBe("100");
    }
    expect(queryOffsets(listUrls)).toEqual(["0", "30", "60", "90"]);
    expect(result.warnings?.[0]).toContain(
      `listed=${total} returned=${total} total=${total} pages=4 state=complete`,
    );
  });
});

describe("SmartRecruiters list deduplication", () => {
  it("deduplicates provider ids across pages and reports unique listed vs returned", async () => {
    const uniqueItems = itemsFor(100);
    await seedKnown(mockDb, freshKnownRows(100));
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        const offset = Number(new URL(url).searchParams.get("offset"));
        const content = offset === 0 ? uniqueItems.slice(0, 100) : uniqueItems.slice(50, 100);
        return Promise.resolve(
          jsonResponse({ content, totalFound: 150, limit: PAGE_LIMIT, offset }),
        );
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(detailCalls).toEqual([]);
    expect(result.jobs).toHaveLength(100);
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=150 total=150 pages=2 state=complete",
    );
    expect(result.warnings?.[0]).toContain(
      "listed=100 hydrated=0 staleFallback=0 failed=0 deferred=0 blankInvalid=0 cacheReused=100",
    );
  });
});
