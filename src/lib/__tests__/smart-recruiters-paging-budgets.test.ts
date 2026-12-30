import { describe, it, expect, vi } from "vitest";
import { jsonResponse, liveShapedDetail, pagedListResponse } from "./smart-recruiters-fixtures";
import {
  PAGE_LIMIT,
  itemsFor,
  queryOffsets,
  runFetchLong,
  setupPagingTestLifecycle,
} from "./smart-recruiters-paging-helpers";
import { isoOffset, knownKey, seedKnown, type KnownRow } from "./smart-recruiters-reuse-helpers";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

setupPagingTestLifecycle(() => mockDb.from.mockReset());

describe("SmartRecruiters full enumeration request budgets", () => {
  it("enumerates Ramboll's 1,150-posting case in 12 list calls with budgeted details and visible deferral", async () => {
    const total = 1150;
    const items = itemsFor(total);
    const listUrls: string[] = [];
    const detailUrls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        return Promise.resolve(pagedListResponse(items, url));
      }
      detailUrls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1150);
    expect(result.jobs).toHaveLength(100);
    expect(listUrls).toHaveLength(12);
    expect(queryOffsets(listUrls)).toEqual(
      Array.from({ length: 12 }, (_, index) => String(index * PAGE_LIMIT)),
    );
    for (const url of listUrls) {
      expect(new URL(url).searchParams.get("limit")).toBe("100");
    }
    expect(detailUrls).toHaveLength(100);
    expect(result.warnings?.[0]).toContain(
      "listed=1150 hydrated=100 staleFallback=0 failed=0 deferred=1050 blankInvalid=0 cacheReused=0",
    );
    expect(result.warnings?.[0]).toContain("budgetDeferred=1050");
    expect(result.warnings?.[0]).toContain(
      "detailRequests=100 due=1150 dueNew=1150 dueStale=0 ageStarved=0",
    );
    expect(result.warnings?.[0]).toContain(
      "listed=1150 returned=1150 total=1150 pages=12 state=complete",
    );
  });

  it("surfaces age starvation for expired known postings beyond the detail budget", async () => {
    const total = 150;
    const rows: KnownRow[] = Array.from({ length: total }, (_, index) => ({
      id: knownKey(`job-${index}`),
      description: `Old description ${index}`,
      description_hydrated_at: isoOffset(-10 * 24 * 60 * 60 * 1000 + index * 60_000),
    }));
    await seedKnown(mockDb, rows);
    const items = itemsFor(total);
    const detailUrls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(pagedListResponse(items, url));
      detailUrls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(total);
    expect(detailUrls).toHaveLength(100);
    expect(result.warnings?.[0]).toContain(
      "listed=150 hydrated=100 staleFallback=50 failed=0 deferred=0 blankInvalid=0 cacheReused=0",
    );
    expect(result.warnings?.[0]).toContain("budgetDeferred=50");
    expect(result.warnings?.[0]).toContain(
      "detailRequests=100 due=150 dueNew=0 dueStale=150 ageStarved=50",
    );
    expect(result.warnings?.[0]).toContain(
      "listed=150 returned=150 total=150 pages=2 state=complete",
    );
  });
});
