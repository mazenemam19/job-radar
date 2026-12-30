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
  makeSelectChain,
  makeUpdateChain,
  seedKnown,
  type KnownRow,
} from "./smart-recruiters-reuse-helpers";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

describe("SmartRecruiters reuse rollback and persistence", () => {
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

  it("rolls back skipping with SMARTRECRUITERS_REUSE_DISABLED=1 while preserving parsing, timestamps and nonblank safeguards", async () => {
    process.env.SMARTRECRUITERS_REUSE_DISABLED = "1";
    const oldAt = isoOffset(-60 * 60 * 1000);
    await seedKnown(mockDb, [
      { id: knownKey("1"), description: "Fresh known", description_hydrated_at: oldAt },
      { id: knownKey("2"), description: "Known good", description_hydrated_at: oldAt },
    ]);
    const detailIds: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      detailIds.push(url.split("/").pop() ?? "");
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { fetchSmartRecruiters, isSmartRecruitersReuseEnabled } =
      await import("../sources/ats/smart-recruiters");
    const { getKnownSmartRecruitersJob } = await import("../sources/ats/known-jobs");

    expect(isSmartRecruitersReuseEnabled("1")).toBe(false);
    expect(isSmartRecruitersReuseEnabled("0")).toBe(true);
    expect(isSmartRecruitersReuseEnabled("")).toBe(true);

    const p1 = fetchSmartRecruiters({ ...baseCompany }, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const first = await p1;
    expect(detailIds).toEqual(["1"]);
    expect(first.ok).toBe(true);
    expect(first.jobs[0].description).toContain("Job Description\n");
    const updated = getKnownSmartRecruitersJob(knownKey("1"));
    expect(updated?.description).toContain("Job Description\n");
    expect(Date.parse(updated?.hydratedAt ?? "")).toBeGreaterThan(Date.parse(oldAt));

    const blankFetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("2")]));
      return Promise.resolve(jsonResponse({ jobAd: { sections: {} } }));
    });
    vi.stubGlobal("fetch", blankFetchMock);
    const p2 = fetchSmartRecruiters({ ...baseCompany }, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const second = await p2;
    expect(second.ok).toBe(true);
    expect(second.jobs[0].description).toBe("Known good");
    expect(second.warnings?.[0]).toContain(
      "listed=1 hydrated=0 staleFallback=1 failed=1 deferred=0 blankInvalid=1 cacheReused=0",
    );
    expect(getKnownSmartRecruitersJob(knownKey("2"))).toEqual({
      description: "Known good",
      hydratedAt: oldAt,
    });
  });

  it("flushes hydration timestamps only for validly hydrated postings", async () => {
    const updates: Array<{ payload: Record<string, unknown>; ids: string[] }> = [];
    const rows: KnownRow[] = [
      {
        id: knownKey("3"),
        description: "Fresh known",
        description_hydrated_at: isoOffset(-3_600_000),
      },
    ];
    mockDb.from.mockImplementation((table: string) => {
      if (table !== "raw_jobs") throw new Error(`unexpected table ${table}`);
      const selectChain = makeSelectChain(rows);
      const updateChain = makeUpdateChain(async (payload, ids) => {
        updates.push({ payload, ids });
        return { error: null };
      });
      return { ...selectChain, update: updateChain.update };
    });
    const {
      loadKnownSmartRecruitersJobsFromDB,
      flushSmartRecruitersHydrationsToDB,
      getKnownSmartRecruitersJob,
    } = await import("../sources/ats/known-jobs");
    await loadKnownSmartRecruitersJobsFromDB();
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/"))
        return Promise.resolve(listResponse([listing("1"), listing("2"), listing("3")]));
      if (url.endsWith("/1")) return Promise.resolve(jsonResponse(liveShapedDetail()));
      return Promise.resolve(jsonResponse({ error: "gone" }, 404));
    });

    const result = await runFetch(fetchMock);
    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(2);
    const hydrated = getKnownSmartRecruitersJob(knownKey("1"));
    expect(hydrated?.hydratedAt).toBeTruthy();

    await flushSmartRecruitersHydrationsToDB();

    expect(updates).toEqual([
      {
        payload: { description_hydrated_at: hydrated?.hydratedAt },
        ids: [knownKey("1")],
      },
    ]);
  });

  it("records reused fresh descriptions as cache-hit detail telemetry", async () => {
    await seedKnown(mockDb, [
      {
        id: knownKey("1"),
        description: "Fresh known",
        description_hydrated_at: isoOffset(-60 * 60 * 1000),
      },
    ]);
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(listResponse([listing("1")])));
    vi.stubGlobal("fetch", fetchMock);
    const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
    const { createAtsRequestTelemetryCollector, runWithAtsRequestTelemetry } =
      await import("../sources/ats/request-telemetry");
    const collector = createAtsRequestTelemetryCollector();

    const pending = runWithAtsRequestTelemetry(collector, () =>
      fetchSmartRecruiters({ ...baseCompany }, "global"),
    );
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const result = await pending;
    const summary = collector.summary();

    expect(result.ok).toBe(true);
    expect(result.jobs[0].description).toBe("Fresh known");
    expect(summary.listRequestCount).toBe(1);
    expect(summary.detailRequestCount).toBe(0);
    expect(summary.cacheHitDetailCount).toBe(1);
  });
});
