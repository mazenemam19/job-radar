import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig } from "@/types";

const company: ATSConfig = {
  name: "Working Nomads",
  slug: "workingnomads",
  country: "Worldwide",
  countryFlag: "🌍",
  ats: "workingnomads",
};

interface FeedEntry {
  url?: unknown;
  title?: unknown;
  description?: unknown;
  company_name?: unknown;
  category_name?: unknown;
  tags?: unknown;
  location?: unknown;
  pub_date?: unknown;
}

function mockFeed(body: unknown, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify(body),
    }),
  );
}

function makeFeedJob(overrides: Partial<FeedEntry> = {}): FeedEntry {
  return {
    url: "https://www.workingnomads.com/job/go/2130106/",
    title: "Talent Partner",
    description: "<p>Build <strong>React</strong> interfaces.</p>",
    company_name: "lemon.io",
    category_name: "Human Resources",
    tags: "recruiting,data engineering,english,business",
    location: "USA, Europe",
    pub_date: "2026-12-29T13:12:00-05:00",
    ...overrides,
  };
}

describe("fetchWorkingNomads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes a positive listing with link-back url and metadata lines", async () => {
    mockFeed([makeFeedJob()]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      id: "global_workingnomads_2130106",
      sourceName: "Working Nomads",
      title: "Talent Partner",
      company: "lemon.io",
      location: "USA, Europe",
      sourceLocation: "USA, Europe",
      url: "https://www.workingnomads.com/job/go/2130106/",
      postedAt: "2026-12-29T18:12:00.000Z",
      dateUnknown: false,
      workplaceType: "remote",
      isRemote: true,
      mode: "global",
    });
    expect(result.jobs[0].description).toBe(
      "Build React interfaces.\n\nCategory: Human Resources\nTags: recruiting, data engineering, english, business",
    );
  });

  it("trims company and location and normalizes tag spacing", async () => {
    mockFeed([
      makeFeedJob({
        company_name: "  Acme GmbH  ",
        location: "  Germany  ",
        tags: " recruiting, , english , ",
      }),
    ]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].company).toBe("Acme GmbH");
    expect(result.jobs[0].location).toBe("Germany");
    expect(result.jobs[0].description).toContain("Tags: recruiting, english");
  });

  it("handles empty and non-string optional fields with safe defaults", async () => {
    mockFeed([
      makeFeedJob({
        description: 42,
        company_name: "   ",
        category_name: 9,
        tags: 7,
        location: null,
        pub_date: 12345,
      }),
    ]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs[0]).toMatchObject({
      company: "Working Nomads",
      location: "Unknown location",
      description: "",
      workplaceType: "remote",
      dateUnknown: true,
    });
    expect(result.jobs[0].postedAt).not.toBe("");
  });

  it("keeps metadata lines when the description is empty", async () => {
    mockFeed([makeFeedJob({ description: "", tags: ", ," })]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].description).toBe("Category: Human Resources");
  });

  it("skips malformed entries without aborting the fetch", async () => {
    mockFeed([
      null,
      "not-an-object",
      {},
      { title: "Missing URL" },
      { url: "https://www.workingnomads.com/job/go/1/" },
      { title: "   ", url: "   " },
      { title: "  Support Engineer  ", url: " https://www.workingnomads.com/job/go/42/ " },
    ]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].title).toBe("Support Engineer");
    expect(result.jobs[0].url).toBe("https://www.workingnomads.com/job/go/42/");
  });

  it("runs malformed entries alone as an empty successful fetch", async () => {
    mockFeed([null, { title: "No URL" }]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(0);
    expect(result.jobs).toEqual([]);
  });
});

describe("fetchWorkingNomads guards and identity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns an empty successful result for an empty feed array", async () => {
    mockFeed([]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(0);
    expect(result.jobs).toEqual([]);
    expect(typeof result.durationMs).toBe("number");
  });

  it("reports a non-array feed response as a shape error", async () => {
    mockFeed({ jobs: [makeFeedJob()] });

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
  });

  it("reports a network failure without jobs", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("boom")));

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toBeTruthy();
  });

  it("does not treat a foreign host /job/go/ path as the numeric listing id", async () => {
    mockFeed([
      makeFeedJob({ url: "https://other.example/job/go/123/", title: "Foreign Host Job" }),
    ]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.jobs[0].id).toMatch(/^global_workingnomads_[0-9a-f]{16}$/);
  });

  it("reports a failed feed fetch without jobs", async () => {
    mockFeed({ error: "unavailable" }, 503);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toBe("HTTP 503");
  });

  it("deduplicates entries sharing a numeric listing id", async () => {
    mockFeed([
      makeFeedJob({ title: "First Pass" }),
      makeFeedJob({
        url: "https://www.workingnomads.com/job/go/2130106",
        title: "Duplicate Listing",
      }),
    ]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].title).toBe("First Pass");
    expect(result.jobs[0].id).toBe("global_workingnomads_2130106");
  });

  it("hashes a non-numeric listing URL into a short deterministic fallback id", async () => {
    const url = "https://www.workingnomads.com/job/custom-role";
    const expectedHash = createHash("sha256").update(url).digest("hex").slice(0, 16);
    mockFeed([makeFeedJob({ url })]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].id).toBe(`global_workingnomads_${expectedHash}`);
    expect(result.jobs[0].id).toMatch(/^global_workingnomads_[0-9a-f]{16}$/);
    expect(result.jobs[0].url).toBe(url);
  });

  it("deduplicates non-numeric URLs by lowercased trimmed url", async () => {
    mockFeed([
      makeFeedJob({ url: "https://www.workingnomads.com/job/Custom-Role", title: "First" }),
      makeFeedJob({
        url: "  https://www.workingnomads.com/job/custom-role  ",
        title: "Second",
      }),
    ]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].title).toBe("First");
  });

  it("marks an unparseable pub_date as dateUnknown", async () => {
    mockFeed([makeFeedJob({ pub_date: "not-a-date" })]);

    const { fetchWorkingNomads } = await import("../sources/ats/workingnomads");
    const result = await fetchWorkingNomads(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].dateUnknown).toBe(true);
    expect(result.jobs[0].postedAt).not.toBe("");
    expect(Number.isNaN(Date.parse(result.jobs[0].postedAt))).toBe(false);
  });
});
