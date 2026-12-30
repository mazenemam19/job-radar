import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  htmlResponse,
  jsonResponse,
  listResponse,
  listing,
  liveShapedDetail,
  runFetch,
} from "./smart-recruiters-fixtures";

describe("fetchSmartRecruiters detail transport failures", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("defers a posting on detail 404 and marks an all-failed batch unhealthy with aggregate counts", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      return Promise.resolve(jsonResponse({ error: "not found" }, 404));
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.error).toBe("SmartRecruiters hydration failed for all 1 listed postings");
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings?.[0]).toContain("listed=1 hydrated=0 staleFallback=0 failed=1");
    expect(result.warnings?.[0]).toContain("deferred=1 blankInvalid=0");
    expect(result.warnings?.[0]).toContain("http=1 network=0 json=0 schema=0 blank=0");
  });

  it("retries a final 429 and reports it as an http hydration failure", async () => {
    const detailMock = vi.fn().mockResolvedValue(jsonResponse({ error: "slow down" }, 429));
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      return detailMock();
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(detailMock).toHaveBeenCalledTimes(4);
    expect(result.warnings?.[0]).toContain("failed=1 deferred=1 blankInvalid=0");
    expect(result.warnings?.[0]).toContain("http=1 network=0 json=0 schema=0 blank=0");
  });

  it("reports timeout/abort detail failures as network failures", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      return Promise.reject(new DOMException("The operation was aborted", "AbortError"));
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.warnings?.[0]).toContain("failed=1 deferred=1 blankInvalid=0");
    expect(result.warnings?.[0]).toContain("http=0 network=1 json=0 schema=0 blank=0");
  });

  it("reports an HTML 200 detail page as a json hydration failure", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      return Promise.resolve(htmlResponse());
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.warnings?.[0]).toContain("failed=1 deferred=1 blankInvalid=0");
    expect(result.warnings?.[0]).toContain("http=0 network=0 json=1 schema=0 blank=0");
  });

  it("reports malformed JSON detail bodies as json hydration failures", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      return Promise.resolve(jsonResponse("{not-json"));
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.warnings?.[0]).toContain("failed=1 deferred=1 blankInvalid=0");
    expect(result.warnings?.[0]).toContain("http=0 network=0 json=1 schema=0 blank=0");
  });
});

describe("fetchSmartRecruiters blank and invalid detail text", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ["schema-invalid empty object", {}, "blankInvalid=1", "schema=1 blank=0"],
    ["valid empty sections", { jobAd: { sections: {} } }, "blankInvalid=1", "schema=0 blank=1"],
    [
      "all-blank section text",
      {
        jobAd: {
          sections: {
            jobDescription: { title: "Job Description", text: "<p>  </p>" },
            companyDescription: { title: "Company Description", text: "<div></div>" },
          },
        },
      },
      "blankInvalid=1",
      "schema=0 blank=1",
    ],
  ] as const)(
    "defers %s as blank/invalid rather than saving a blank description",
    async (_name, detailBody, blankCount, breakdown) => {
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
        return Promise.resolve(jsonResponse(detailBody));
      });

      const result = await runFetch(fetchMock);

      expect(result.ok).toBe(false);
      expect(result.jobs).toEqual([]);
      expect(result.warnings?.[0]).toContain("listed=1 hydrated=0 staleFallback=0 failed=1");
      expect(result.warnings?.[0]).toContain(`deferred=1 ${blankCount}`);
      expect(result.warnings?.[0]).toContain(breakdown);
    },
  );

  it("keeps partial progress, omits only unusable postings, and warns with counts", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/"))
        return Promise.resolve(listResponse([listing("1"), listing("2")]));
      if (url.endsWith("/1")) return Promise.resolve(jsonResponse(liveShapedDetail()));
      return Promise.resolve(jsonResponse({ jobAd: { sections: {} } }));
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(2);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].url).toContain("/1");
    expect(result.warnings?.[0]).toContain("listed=2 hydrated=1 staleFallback=0 failed=1");
    expect(result.warnings?.[0]).toContain("deferred=1 blankInvalid=1");
    expect(result.warnings?.[0]).toContain("schema=0 blank=1");
  });
});
