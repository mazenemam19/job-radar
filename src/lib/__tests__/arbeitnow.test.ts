import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig } from "@/types";
import type { JobMode } from "@/lib/types";

const company: ATSConfig = {
  name: "Arbeitnow",
  slug: "arbeitnow",
  country: "Worldwide",
  countryFlag: "🌍",
  ats: "arbeitnow",
};

const API = "https://www.arbeitnow.com/api/job-board-api";
const PAGE2 = `${API}?page=2`;
const CREATED_AT = 1798574435;
const LISTING_URL =
  "https://www.arbeitnow.com/jobs/companies/acme-gmbh/senior-react-engineer-123456";

interface FeedJob {
  slug: string;
  company_name: string;
  title: string;
  description: string;
  remote: boolean;
  url: string;
  tags: string[];
  job_types: string[];
  location: string;
  created_at: number;
}

function makeFeedJob(overrides: Partial<FeedJob> = {}): FeedJob {
  return {
    slug: "senior-react-engineer-munich-123456",
    company_name: "Acme GmbH",
    title: "Senior React Engineer",
    description: "<p>Build <strong>React</strong> interfaces.</p>",
    remote: false,
    url: LISTING_URL,
    tags: ["Engineering", "React"],
    job_types: ["Full Time"],
    location: "Munich, Bavaria",
    created_at: CREATED_AT,
    ...overrides,
  };
}

function feed(jobs: unknown[], next: string | null = null) {
  return { data: jobs, links: { next }, meta: { per_page: 300 } };
}

function pageResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify(body),
  };
}

function mockArbeitnowPages(pages: unknown[]) {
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

async function fetchFeed(mode: JobMode = "global", signal?: AbortSignal) {
  const { fetchArbeitnow } = await import("../sources/ats/arbeitnow");
  return fetchArbeitnow(company, mode, signal);
}

describe("fetchArbeitnow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes a positive listing with its unchanged link-back url", async () => {
    mockArbeitnowPages([feed([makeFeedJob()])]);
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      id: "global_arbeitnow_senior-react-engineer-munich-123456",
      title: "Senior React Engineer",
      company: "Acme GmbH",
      location: "Munich, Bavaria",
      url: LISTING_URL,
      postedAt: new Date(CREATED_AT * 1000).toISOString(),
      workplaceType: "unknown",
      isRemote: false,
      mode: "global",
    });
    expect(result.jobs[0].description).toContain("Tags: Engineering, React");
    expect(result.jobs[0].employmentTypes).toContain("full_time");
  });

  it("maps the job_types list through employment inference", async () => {
    mockArbeitnowPages([feed([makeFeedJob({ job_types: ["Werkstudent", "Part Time"] })])]);
    const result = await fetchFeed();
    expect(result.jobs[0].employmentTypes).toEqual(
      expect.arrayContaining(["working_student", "part_time"]),
    );
  });

  it("keeps remote=false inferable and marks remote=true as remote", async () => {
    mockArbeitnowPages([
      feed([
        makeFeedJob({ slug: "onsite-role", remote: false, location: "Munich" }),
        makeFeedJob({ slug: "remote-role", remote: true, location: "Berlin" }),
      ]),
    ]);
    const result = await fetchFeed("local");
    expect(result.jobs[0]).toMatchObject({
      workplaceType: "unknown",
      isRemote: false,
      mode: "local",
    });
    expect(result.jobs[1]).toMatchObject({
      workplaceType: "remote",
      isRemote: true,
      mode: "global",
      location: "Berlin",
    });
  });

  it("treats placeholder locations as empty", async () => {
    mockArbeitnowPages([feed([makeFeedJob({ location: "Unknown location" })])]);

    const { fetchArbeitnow } = await import("../sources/ats/arbeitnow");
    const result = await fetchArbeitnow(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].city ?? null).toBeNull();
    expect(result.jobs[0].country_code ?? null).toBeNull();
  });

  it("follows links.next across ?page= pages and combines results", async () => {
    mockArbeitnowPages([
      feed([makeFeedJob({ slug: "page-one-role" })], PAGE2),
      feed([makeFeedJob({ slug: "page-two-role", title: "Second Role" })], null),
    ]);
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(2);
    expect(result.jobs).toHaveLength(2);
    const fetchMock = vi.mocked(globalThis.fetch);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe(API);
    expect(String(fetchMock.mock.calls[1][0])).toContain("page=2");
  });

  it("stops walking at the page cap", async () => {
    const pages = Array.from({ length: 4 }, (_, i) => ({
      data: [makeFeedJob({ slug: `role-${i}` })],
      links: { next: `${API}?page=${i + 2}` },
      meta: { per_page: 300 },
    }));
    mockArbeitnowPages(pages);
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(3);
    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(3);
  });

  it("stops on an empty page even when links.next is present", async () => {
    mockArbeitnowPages([{ data: [], links: { next: PAGE2 }, meta: { per_page: 300 } }]);
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(0);
    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(1);
  });
});

describe("fetchArbeitnow guards", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("skips malformed entries without aborting the fetch", async () => {
    mockArbeitnowPages([
      feed([
        null as unknown as FeedJob,
        { ...makeFeedJob(), title: "   " },
        { ...makeFeedJob(), slug: "no-url", url: "" },
        makeFeedJob({
          slug: "odd-arrays",
          tags: "not-an-array" as unknown as string[],
          job_types: 42 as unknown as string[],
          description: 123 as unknown as string,
        }),
      ]),
    ]);
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].description).not.toContain("Tags:");
  });

  it.each([
    ["a non-object body", "not-an-object"],
    ["a missing data array", { error: "blocked" }],
    ["a non-array data field", { data: "nope" }],
  ])("reports %s as a fetch error", async (_label, body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(pageResponse(body)));
    const result = await fetchFeed();
    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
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
    const result = await fetchFeed();
    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toBeTruthy();
  });

  it("returns page-one jobs with a warning when a later page fails", async () => {
    let call = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => {
        call++;
        if (call === 1) return pageResponse(feed([makeFeedJob()], PAGE2));
        return {
          ok: false,
          status: 500,
          headers: new Headers({ "content-type": "application/json" }),
          text: async () => "",
        };
      }),
    );
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(1);
    expect(result.warnings?.[0]).toContain("page 2");
  });

  it("stops cleanly without a warning when aborted after page one", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => {
        const response = pageResponse(feed([makeFeedJob()], PAGE2));
        controller.abort();
        return response;
      }),
    );
    const result = await fetchFeed("global", controller.signal);
    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(1);
    expect(result.warnings).toBeUndefined();
    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(1);
  });

  it("deduplicates listings sharing a slug or url across pages", async () => {
    const noSlug = makeFeedJob({
      slug: undefined as unknown as string,
      url: "https://www.arbeitnow.com/jobs/companies/acme/url-only",
    });
    mockArbeitnowPages([
      feed([makeFeedJob({ slug: "dup-role" }), noSlug], PAGE2),
      feed([
        makeFeedJob({ slug: " DUP-ROLE ", title: "Re-listed role" }),
        { ...noSlug, title: "Re-listed url-only role" },
      ]),
    ]);
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(2);
    expect(result.jobs).toHaveLength(2);
    expect(result.jobs[0].id).toBe("global_arbeitnow_dup-role");
    expect(result.jobs[0].title).toBe("Senior React Engineer");
  });
});

describe("fetchArbeitnow identity and dates", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hashes a non-token slug or missing slug into a short deterministic id", async () => {
    const badSlug = "role with spaces/ü";
    const badUrl = "https://www.arbeitnow.com/jobs/companies/acme/bad";
    const urlOnly = "https://www.arbeitnow.com/jobs/companies/acme/url-only";
    mockArbeitnowPages([
      feed([
        makeFeedJob({ slug: badSlug, url: badUrl }),
        makeFeedJob({ slug: undefined as unknown as string, url: urlOnly }),
      ]),
    ]);
    const result = await fetchFeed();
    const slugHash = createHash("sha256").update(badSlug).digest("hex").slice(0, 16);
    const urlHash = createHash("sha256").update(urlOnly).digest("hex").slice(0, 16);
    expect(result.jobs[0].id).toBe(`global_arbeitnow_${slugHash}`);
    expect(result.jobs[1].id).toBe(`global_arbeitnow_${urlHash}`);
    expect(result.jobs[0].id).toMatch(/^global_arbeitnow_[0-9a-f]{16}$/);
    expect(result.jobs[0].url).toBe(badUrl);
  });

  it("handles invalid or out-of-range created_at values", async () => {
    mockArbeitnowPages([
      feed([
        makeFeedJob({ slug: "bad-string", created_at: "not-a-number" as unknown as number }),
        makeFeedJob({ slug: "null-number", created_at: null as unknown as number }),
        makeFeedJob({ slug: "out-of-range", created_at: 1e20 }),
      ]),
    ]);
    const result = await fetchFeed();
    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(3);
    for (const job of result.jobs) {
      expect(job.dateUnknown).toBe(true);
      expect(Number.isNaN(new Date(job.postedAt).getTime())).toBe(false);
    }
  });
});
