import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ATSConfig } from "@/types";
import { canonicalPostingId } from "../canonical-posting-id";

vi.mock("../sources/ats/known-jobs", () => ({
  getKnownWorkableDescription: vi.fn(() => undefined),
}));

const workableCompany: ATSConfig = {
  name: "Acme",
  slug: "acme",
  country: "US",
  countryFlag: "US",
  ats: "workable",
};

function jsonResponse(body: unknown, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("ATS request telemetry boundaries", () => {
  it("distinguishes the initial request from a 429 retry and status classes", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({
            status: 429,
            ok: false,
            headers: new Headers(),
            text: async () => "",
          });
        }
        return Promise.resolve(jsonResponse({ jobs: [] }));
      }),
    );

    const { safeFetch } = await import("../sources/ats/http");
    const { createAtsRequestTelemetryCollector, runWithAtsRequestTelemetry } =
      await import("../sources/ats/request-telemetry");
    const collector = createAtsRequestTelemetryCollector();
    const pending = runWithAtsRequestTelemetry(collector, () =>
      safeFetch("https://boards-api.greenhouse.io/v1/boards/acme/jobs"),
    );
    await vi.runAllTimersAsync();
    const res = await pending;
    const summary = collector.summary();

    expect(res?.status).toBe(200);
    expect(summary.requestAttempts).toBe(2);
    expect(summary.initialRequestCount).toBe(1);
    expect(summary.retryCount).toBe(1);
    expect(summary.retryAfter429Count).toBe(1);
    expect(summary.listRequestCount).toBe(2);
    expect(summary.detailRequestCount).toBe(0);
    expect(summary.statusClassCounts["429"]).toBe(1);
    expect(summary.statusClassCounts["2xx"]).toBe(1);
  });

  it("classifies list, page, and detail requests at the safeFetch boundary", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({}))),
    );
    const { safeFetch } = await import("../sources/ats/http");
    const { createAtsRequestTelemetryCollector, runWithAtsRequestTelemetry } =
      await import("../sources/ats/request-telemetry");
    const collector = createAtsRequestTelemetryCollector();

    const urls = [
      "https://boards-api.greenhouse.io/v1/boards/acme/jobs",
      "https://www.arbeitnow.com/api/job-board-api?page=2",
      "https://himalayas.app/jobs/api?limit=20&cursor=abc",
      "https://api.smartrecruiters.com/v1/companies/acme/postings?offset=100&limit=100",
      "https://api.smartrecruiters.com/v1/companies/acme/postings/123",
      "https://acme.bamboohr.com/careers/123/detail",
    ];
    for (const url of urls) {
      const pending = runWithAtsRequestTelemetry(collector, () => safeFetch(url));
      await vi.runAllTimersAsync();
      await pending;
    }
    const summary = collector.summary();

    expect(summary.requestAttempts).toBe(6);
    expect(summary.listRequestCount).toBe(1);
    expect(summary.pageRequestCount).toBe(3);
    expect(summary.detailRequestCount).toBe(2);
  });

  it("records Workable list retries and detail work with explicit kinds", async () => {
    let listCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (!url.includes("/jobs/")) {
          listCalls += 1;
          if (listCalls === 1) {
            return Promise.resolve({ status: 429, ok: false, headers: new Headers() });
          }
          return Promise.resolve(
            jsonResponse({
              jobs: [{ shortcode: "job-1", title: "Role 1", description: "fallback" }],
            }),
          );
        }
        return Promise.resolve(jsonResponse({ full_description: "detail description" }));
      }),
    );

    const { fetchWorkable } = await import("../sources/ats/workable");
    const { createAtsRequestTelemetryCollector, runWithAtsRequestTelemetry } =
      await import("../sources/ats/request-telemetry");
    const collector = createAtsRequestTelemetryCollector();
    const pending = runWithAtsRequestTelemetry(collector, () =>
      fetchWorkable(workableCompany, "local"),
    );
    await vi.advanceTimersByTimeAsync(40_000);
    const result = await pending;
    const summary = collector.summary();

    expect(result.ok).toBe(true);
    expect(summary.requestAttempts).toBe(3);
    expect(summary.initialRequestCount).toBe(2);
    expect(summary.retryCount).toBe(1);
    expect(summary.retryAfter429Count).toBe(1);
    expect(summary.listRequestCount).toBe(2);
    expect(summary.detailRequestCount).toBe(1);
    expect(summary.cacheHitDetailCount).toBe(0);
    expect(summary.statusClassCounts["429"]).toBe(1);
    expect(summary.statusClassCounts["2xx"]).toBe(2);
  });

  it("records Workable cache-hit details without counting a detail request", async () => {
    const knownUrl = "https://apply.workable.com/acme/j/known-1/";
    const knownId = canonicalPostingId("workable", "local_workable_acme_known-1", knownUrl);
    const knownModule = await import("../sources/ats/known-jobs");
    vi.mocked(knownModule.getKnownWorkableDescription).mockImplementation((id: string) =>
      id === knownId ? "cached description" : undefined,
    );
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          jobs: [
            {
              shortcode: "known-1",
              title: "Known Role",
              url: knownUrl,
              description: "list fallback",
            },
          ],
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { fetchWorkable } = await import("../sources/ats/workable");
    const { createAtsRequestTelemetryCollector, runWithAtsRequestTelemetry } =
      await import("../sources/ats/request-telemetry");
    const collector = createAtsRequestTelemetryCollector();
    const pending = runWithAtsRequestTelemetry(collector, () =>
      fetchWorkable(workableCompany, "local"),
    );
    await vi.advanceTimersByTimeAsync(40_000);
    await pending;
    const summary = collector.summary();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(summary.requestAttempts).toBe(1);
    expect(summary.listRequestCount).toBe(1);
    expect(summary.detailRequestCount).toBe(0);
    expect(summary.cacheHitDetailCount).toBe(1);
  });
});
