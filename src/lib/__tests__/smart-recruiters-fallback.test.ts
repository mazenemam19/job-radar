import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resetKnownSmartRecruitersDescriptions } from "../sources/ats/known-jobs";
import {
  ADVANCE_MS,
  baseCompany,
  jsonResponse,
  listResponse,
  listing,
  liveShapedDetail,
  runFetch,
} from "./smart-recruiters-fixtures";

describe("fetchSmartRecruiters stale fallback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetKnownSmartRecruitersDescriptions();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("retains prior nonblank text as stale fallback with current list metadata and never replaces it with blank output", async () => {
    let phase = 1;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        if (phase === 1) return Promise.resolve(listResponse([listing("1")]));
        return Promise.resolve(
          listResponse([
            listing("1", {
              name: "Updated Senior Engineer",
              location: { fullLocation: "Melbourne, VIC, Australia" },
              releasedDate: "2026-12-29T09:00:00.000Z",
            }),
          ]),
        );
      }
      if (phase === 1) return Promise.resolve(jsonResponse(liveShapedDetail()));
      if (phase === 2) return Promise.resolve(jsonResponse({ jobAd: { sections: {} } }));
      return Promise.resolve(jsonResponse({ error: "gone" }, 404));
    });

    vi.stubGlobal("fetch", fetchMock);
    const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");

    const firstPending = fetchSmartRecruiters({ ...baseCompany }, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const first = await firstPending;
    expect(first.ok).toBe(true);
    expect(first.jobs).toHaveLength(1);
    const originalDescription = first.jobs[0].description;
    expect(originalDescription).toContain("Job Description\n");

    vi.setSystemTime(Date.now() + 7 * 24 * 60 * 60 * 1000);
    phase = 2;
    const secondPending = fetchSmartRecruiters({ ...baseCompany }, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const second = await secondPending;

    expect(second.ok).toBe(true);
    expect(second.jobs).toHaveLength(1);
    expect(second.jobs[0].title).toBe("Updated Senior Engineer");
    expect(second.jobs[0].location).toContain("Melbourne");
    expect(second.jobs[0].postedAt).toBe("2026-12-29T09:00:00.000Z");
    expect(second.jobs[0].description).toBe(originalDescription);
    expect(second.warnings?.[0]).toContain(
      "listed=1 hydrated=0 staleFallback=1 failed=1 deferred=0 blankInvalid=1",
    );
    expect(second.warnings?.[0]).toContain("stale fallback retained prior nonblank descriptions");
    expect(second.warnings?.[0]).toContain("schema=0 blank=1");

    phase = 3;
    const thirdPending = fetchSmartRecruiters({ ...baseCompany }, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const third = await thirdPending;

    expect(third.ok).toBe(true);
    expect(third.jobs).toHaveLength(1);
    expect(third.jobs[0].description).toBe(originalDescription);
    expect(third.warnings?.[0]).toContain("staleFallback=1 failed=1 deferred=0 blankInvalid=0");
    expect(third.warnings?.[0]).toContain("http=1");
  });

  it("defers a posting with no prior text once its detail fails", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      return Promise.resolve(jsonResponse({ error: "gone" }, 404));
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.warnings?.[0]).toContain("staleFallback=0 failed=1 deferred=1");
  });
});
