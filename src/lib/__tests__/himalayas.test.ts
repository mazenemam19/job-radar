import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig, HimalayasFeedResponse, HimalayasJob } from "@/types";

const company: ATSConfig = {
  name: "Himalayas",
  slug: "himalayas",
  country: "Worldwide",
  countryFlag: "🌍",
  ats: "himalayas",
};

function pageResponse(body: HimalayasFeedResponse) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify(body),
  };
}

function mockHimalayasPages(pages: HimalayasFeedResponse[]) {
  let index = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => {
      const body = pages[Math.min(index, pages.length - 1)];
      index++;
      return pageResponse(body);
    }),
  );
}

function makeFeedJob(overrides: Partial<HimalayasJob> = {}): HimalayasJob {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    guid: "https://himalayas.app/companies/acme/jobs/senior-react-engineer",
    title: "Senior React Engineer",
    companyName: "Acme",
    companySlug: "acme",
    employmentType: "Full Time",
    seniority: ["Senior"],
    locationRestrictions: ["Germany"],
    categories: ["React", "Frontend"],
    description: "<p>Build <strong>React</strong> interfaces.</p>",
    pubDate: nowSec - 3600,
    expiryDate: nowSec + 86400,
    applicationLink:
      "https://himalayas.app/companies/acme/jobs/senior-react-engineer?utm_source=api",
    ...overrides,
  };
}

describe("fetchHimalayas", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes a positive listing with its unchanged application link", async () => {
    mockHimalayasPages([{ jobs: [makeFeedJob()] }]);

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs[0]).toMatchObject({
      location: "Germany",
      city: null,
      country: "Germany",
      countryCode: "DE",
      countryFlag: "🇩🇪",
      company: "Acme",
      workplaceType: "remote",
      isRemote: true,
      mode: "global",
      url: "https://himalayas.app/companies/acme/jobs/senior-react-engineer?utm_source=api",
    });
    expect(result.jobs[0].employmentTypes).toContain("full_time");
    expect(result.jobs[0].description).toContain("Categories: React, Frontend");
  });

  it("treats empty location restrictions as Worldwide (unresolved country)", async () => {
    mockHimalayasPages([{ jobs: [makeFeedJob({ locationRestrictions: [] })] }]);

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].location).toBe("Worldwide");
    expect(result.jobs[0].countryCode).toBeNull();
    expect(result.jobs[0].workplaceType).toBe("remote");
  });

  it("follows nextCursor across pages and combines the results", async () => {
    mockHimalayasPages([
      {
        jobs: [makeFeedJob({ guid: "https://himalayas.app/companies/a/jobs/one" })],
        nextCursor: "CUR1",
      },
      {
        jobs: [
          makeFeedJob({ guid: "https://himalayas.app/companies/b/jobs/two", title: "Second Role" }),
        ],
      },
    ]);

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(2);
    expect(result.jobs).toHaveLength(2);
    const fetchMock = vi.mocked(globalThis.fetch);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("cursor=CUR1");
  });

  it("deduplicates listings sharing a guid across pages", async () => {
    const job = makeFeedJob();
    mockHimalayasPages([
      { jobs: [job], nextCursor: "CUR1" },
      { jobs: [{ ...job, title: "Same listing, re-listed" }] },
    ]);

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
  });

  it("drops listings past their expiryDate", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    mockHimalayasPages([
      {
        jobs: [
          makeFeedJob({
            guid: "https://himalayas.app/companies/a/jobs/expired",
            expiryDate: nowSec - 60,
          }),
          makeFeedJob({
            guid: "https://himalayas.app/companies/b/jobs/live",
            expiryDate: nowSec + 3600,
          }),
        ],
      },
    ]);

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
  });

  it("returns page-one jobs with a warning when a later page fails", async () => {
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => {
        call++;
        if (call === 1) return pageResponse({ jobs: [makeFeedJob()], nextCursor: "CUR1" });
        return {
          ok: false,
          status: 404,
          headers: new Headers({ "content-type": "application/json" }),
          text: async () => "",
        };
      }),
    );

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(1);
    expect(result.warnings?.[0]).toContain("page 2");
  });

  it("derives a compact id from the guid URL instead of the full URL", async () => {
    mockHimalayasPages([{ jobs: [makeFeedJob()] }]);

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.jobs[0].id).toBe("global_himalayas_acme_senior-react-engineer");
    expect(result.jobs[0].id).not.toContain("https://");
  });

  it("keeps a non-URL guid as the identity fallback", async () => {
    mockHimalayasPages([{ jobs: [makeFeedJob({ guid: "job-12345", companySlug: undefined })] }]);

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.jobs[0].id).toBe("global_himalayas_job-12345");
  });

  it("reports a failed first page as a fetch error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => "",
      }),
    );

    const { fetchHimalayas } = await import("../sources/ats/himalayas");
    const result = await fetchHimalayas(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toBeTruthy();
  });
});
