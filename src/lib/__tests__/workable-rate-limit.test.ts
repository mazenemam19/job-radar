import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ATSConfig } from "@/types";
import { WORKABLE_LANE_COUNT } from "../sources/ats/workable";

const baseCompany: ATSConfig = {
  name: "Acme",
  slug: "acme",
  country: "US",
  countryFlag: "🇺🇸",
  ats: "workable",
};

function mockListResponse(jobs: unknown[] = []) {
  return {
    status: 200,
    ok: true,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify({ jobs }),
  };
}

const ADVANCE_MS = 40_000;

describe("Workable fetcher rate-limit handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("caps concurrent list-call requests at the lane count across mixed local/global companies", async () => {
    let active = 0;
    let maxActive = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        return new Promise((resolve) => {
          setTimeout(() => {
            active -= 1;
            resolve(mockListResponse());
          }, 5000);
        });
      }),
    );

    const { fetchWorkable } = await import("../sources/ats/workable");

    const pending = Promise.all([
      fetchWorkable({ ...baseCompany, slug: "local-1" }, "local"),
      fetchWorkable({ ...baseCompany, slug: "local-2" }, "local"),
      fetchWorkable({ ...baseCompany, slug: "local-3" }, "local"),
      fetchWorkable({ ...baseCompany, slug: "global-1" }, "global"),
      fetchWorkable({ ...baseCompany, slug: "global-2" }, "global"),
      fetchWorkable({ ...baseCompany, slug: "global-3" }, "global"),
    ]);
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    await pending;

    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(WORKABLE_LANE_COUNT);
  });

  it("caps concurrent detail-page requests for a single company at the lane count", async () => {
    let active = 0;
    let maxActive = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const isDetail = url.includes("/jobs/");
        return new Promise((resolve) => {
          setTimeout(() => {
            active -= 1;
            resolve(
              isDetail
                ? { status: 200, ok: true, headers: new Headers(), json: async () => ({}) }
                : mockListResponse(
                    Array.from({ length: 5 }, (_, i) => ({
                      shortcode: `job-${i}`,
                      title: `Role ${i}`,
                      description: "",
                    })),
                  ),
            );
          }, 5000);
        });
      }),
    );

    const { fetchWorkable } = await import("../sources/ats/workable");
    const pending = fetchWorkable({ ...baseCompany, slug: "many-jobs-co" }, "local");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    await pending;

    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(WORKABLE_LANE_COUNT);
  });

  it("stops fetching detail pages for later batches once the slug gets blocked mid-fanout", async () => {
    let detailFetchCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        const isDetail = url.includes("/jobs/");
        if (isDetail) detailFetchCount += 1;
        if (isDetail) {
          return Promise.resolve({ status: 429, ok: false, headers: new Headers() });
        }
        return Promise.resolve(
          mockListResponse(
            Array.from({ length: 15 }, (_, i) => ({
              shortcode: `job-${i}`,
              title: `Role ${i}`,
              description: "",
            })),
          ),
        );
      }),
    );

    const { fetchWorkable } = await import("../sources/ats/workable");
    const pending = fetchWorkable({ ...baseCompany, slug: "always-429-co" }, "local");
    await vi.advanceTimersByTimeAsync(300_000);
    await pending;

    expect(detailFetchCount).toBeLessThan(15 * 2);
  });

  it("retries a 429 on the list endpoint instead of giving up immediately", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({ status: 429, ok: false, headers: new Headers() });
        }
        return Promise.resolve(mockListResponse());
      }),
    );

    const { fetchWorkable } = await import("../sources/ats/workable");
    const pending = fetchWorkable({ ...baseCompany, slug: "flaky-co" }, "local");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const result = await pending;

    expect(calls).toBe(2);
    expect(result.ok).toBe(true);
  });

  it("distinguishes a rate-limited detail fetch (429 exhausted) from a genuine dead link (404) in the warning", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (!url.includes("/jobs/")) {
          return Promise.resolve(
            mockListResponse([
              { shortcode: "dead-job", title: "Dead Job", description: "" },
              { shortcode: "throttled-job", title: "Throttled Job", description: "" },
            ]),
          );
        }
        if (url.includes("dead-job")) {
          return Promise.resolve({ status: 404, ok: false, headers: new Headers() });
        }
        return Promise.resolve({ status: 429, ok: false, headers: new Headers() });
      }),
    );

    const { fetchWorkable } = await import("../sources/ats/workable");
    const pending = fetchWorkable({ ...baseCompany, slug: "mixed-failures-co" }, "local");
    await vi.advanceTimersByTimeAsync(300_000);
    const result = await pending;

    expect(result.warnings).toEqual([
      "2/2 job detail fetches failed (1 rate-limited, 1 dead/removed links) — used list description as fallback",
    ]);
  });
});
