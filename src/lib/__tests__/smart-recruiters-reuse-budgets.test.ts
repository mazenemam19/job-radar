import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  ADVANCE_MS,
  baseCompany,
  jsonResponse,
  listResponse,
  listing,
  liveShapedDetail,
  runFetch,
} from "./smart-recruiters-fixtures";
import {
  REUSE_NOW,
  isoOffset,
  knownKey,
  seedKnown,
  type KnownRow,
} from "./smart-recruiters-reuse-helpers";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

async function runFetchLong(fetchMock: ReturnType<typeof vi.fn>, signal?: AbortSignal) {
  vi.stubGlobal("fetch", fetchMock);
  const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
  const pending = fetchSmartRecruiters({ ...baseCompany }, "global", signal);
  await vi.advanceTimersByTimeAsync(300_000);
  return pending;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(REUSE_NOW);
  delete process.env.SMARTRECRUITERS_REUSE_DISABLED;
  mockDb.from.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  delete process.env.SMARTRECRUITERS_REUSE_DISABLED;
});

describe("SmartRecruiters detail ordering and budgets", () => {
  it("orders unseen/blank work newest-first, then expired work oldest-first", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await seedKnown(mockDb, [
      {
        id: knownKey("expired-newer"),
        description: "Expired newer",
        description_hydrated_at: isoOffset(-8 * 24 * 60 * 60 * 1000),
      },
      {
        id: knownKey("expired-older"),
        description: "Expired older",
        description_hydrated_at: isoOffset(-10 * 24 * 60 * 60 * 1000),
      },
    ]);
    const items = [
      listing("expired-newer"),
      listing("unseen-older", { releasedDate: "2026-12-20T00:00:00.000Z" }),
      listing("expired-older"),
      listing("unseen-newer", { releasedDate: "2026-12-28T00:00:00.000Z" }),
    ];
    const detailOrder: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse(items));
      detailOrder.push(url.split("/").pop() ?? "");
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(detailOrder).toEqual(["unseen-newer", "unseen-older", "expired-older", "expired-newer"]);
  });

  it("caps per-company details at 100, selecting newest unseen jobs and omitting unseen deferrals", async () => {
    await seedKnown(mockDb, []);
    const items = Array.from({ length: 102 }, (_, index) =>
      listing(`job-${index}`, {
        releasedDate: new Date(Date.UTC(2026, 11, 1) + index * 3_600_000).toISOString(),
      }),
    );
    const detailIds: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse(items));
      detailIds.push(url.split("/").pop() ?? "");
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(100);
    expect(detailIds.slice().sort()).toEqual(
      Array.from({ length: 100 }, (_, index) => `job-${index + 2}`).sort(),
    );
    const returnedIds = new Set(result.jobs.map((job) => job.url.split("/").pop()));
    expect(returnedIds.has("job-0")).toBe(false);
    expect(returnedIds.has("job-1")).toBe(false);
    expect(result.warnings?.[0]).toContain(
      "listed=102 hydrated=100 staleFallback=0 failed=0 deferred=2 blankInvalid=0 cacheReused=0",
    );
    expect(result.warnings?.[0]).toContain("budgetDeferred=2");
  });

  it("caps expired hydration oldest-first and keeps known nonblank deferrals as stale fallbacks", async () => {
    const rows: KnownRow[] = Array.from({ length: 102 }, (_, index) => ({
      id: knownKey(`job-${index}`),
      description: `Old description ${index}`,
      description_hydrated_at: new Date(
        REUSE_NOW.getTime() - 10 * 24 * 60 * 60 * 1000 + index * 60_000,
      ).toISOString(),
    }));
    await seedKnown(mockDb, rows);
    const items = Array.from({ length: 102 }, (_, index) => listing(`job-${index}`));
    const detailIds: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse(items));
      detailIds.push(url.split("/").pop() ?? "");
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(102);
    expect(detailIds.slice().sort()).toEqual(
      Array.from({ length: 100 }, (_, index) => `job-${index}`).sort(),
    );
    expect(result.jobs.find((job) => job.url.endsWith("/job-100"))?.description).toBe(
      "Old description 100",
    );
    expect(result.jobs.find((job) => job.url.endsWith("/job-101"))?.description).toBe(
      "Old description 101",
    );
    expect(result.jobs.find((job) => job.url.endsWith("/job-0"))?.description).toContain(
      "Job Description\n",
    );
    expect(result.warnings?.[0]).toContain(
      "listed=102 hydrated=100 staleFallback=2 failed=0 deferred=0 blankInvalid=0 cacheReused=0",
    );
    expect(result.warnings?.[0]).toContain("budgetDeferred=2");
  });

  it("enforces the global per-run detail budget across SmartRecruiters companies", async () => {
    await seedKnown(mockDb, []);
    const firstItems = Array.from({ length: 100 }, (_, index) => listing(`first-${index}`));
    const otherCompany = { ...baseCompany, name: "Other Co", slug: "OtherCo" };
    let detailCalls = 0;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        if (url.includes("/OtherCo/")) return Promise.resolve(listResponse([listing("other-1")]));
        return Promise.resolve(listResponse(firstItems));
      }
      detailCalls += 1;
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const first = await runFetchLong(fetchMock);
    expect(first.ok).toBe(true);
    expect(first.jobs).toHaveLength(100);

    const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
    const secondPending = fetchSmartRecruiters({ ...otherCompany }, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const second = await secondPending;

    expect(detailCalls).toBe(100);
    expect(second.ok).toBe(false);
    expect(second.jobs).toEqual([]);
    expect(second.error).toBe("SmartRecruiters hydration failed for all 1 listed postings");
    expect(second.warnings?.[0]).toContain(
      "listed=1 hydrated=0 staleFallback=0 failed=0 deferred=1 blankInvalid=0 cacheReused=0",
    );
    expect(second.warnings?.[0]).toContain("budgetDeferred=1");
  });
});

describe("SmartRecruiters abort semantics", () => {
  it("does not launch detail requests after abort and never starts background work", async () => {
    await seedKnown(mockDb, []);
    const controller = new AbortController();
    let detailCalls = 0;
    let totalCalls = 0;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      totalCalls += 1;
      if (!url.includes("/postings/")) {
        controller.abort();
        return Promise.resolve(listResponse([listing("1"), listing("2")]));
      }
      detailCalls += 1;
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetch(fetchMock, controller.signal);

    expect(detailCalls).toBe(0);
    expect(totalCalls).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.warnings?.[0]).toContain("deferred=2");
    expect(result.warnings?.[0]).toContain("budgetDeferred=2");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    expect(detailCalls).toBe(0);
    expect(totalCalls).toBe(1);
  });

  it("launches no network requests when already aborted", async () => {
    await seedKnown(mockDb, []);
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
    const pending = fetchSmartRecruiters({ ...baseCompany }, "global", controller.signal);
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const result = await pending;

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.error).toBe("Network/Timeout");
  });
});
