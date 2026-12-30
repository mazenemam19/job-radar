import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig } from "@/types";
import { fetchFau } from "../sources/ats/fau";

const company: ATSConfig = {
  name: "FAU Jobs",
  slug: "fau",
  country: "Germany",
  countryFlag: "🇩🇪",
  ats: "fau" as unknown as ATSConfig["ats"],
};

const BASE_FIELDS = {
  title: "Wissenschaftlicher Mitarbeiter (m/w/d)",
  link: "https://www.jobs.fau.de/jobs/wissenschaftlicher-mitarbeiter-m-w-d-93502672/",
  guid: "https://www.jobs.fau.de/jobs/wissenschaftlicher-mitarbeiter-m-w-d-93502672/",
  pubDate: "Tue, 22 Dec 2026 19:21:56 +0000",
};

type FeedTag = keyof typeof BASE_FIELDS;
type FeedFields = Partial<Record<FeedTag, string | null>>;

function itemXml(overrides: FeedFields = {}): string {
  const fields = { ...BASE_FIELDS, ...overrides };
  const body = (Object.keys(fields) as FeedTag[])
    .map((tag) => ({ tag, value: fields[tag] }))
    .filter((entry): entry is { tag: FeedTag; value: string } => typeof entry.value === "string")
    .map(({ tag, value }) => `<${tag}>${value}</${tag}>`)
    .join("\n");
  return `<item>\n${body}\n</item>`;
}

function rssXml(items: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>FAU Jobs</title>${items.join("")}</channel></rss>`;
}

function mockFeed(body: string, ok = true, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok,
      status,
      headers: new Headers({ "content-type": "application/rss+xml; charset=utf-8" }),
      text: async () => body,
    }),
  );
}

async function runFetch(items: string[], mode: "global" | "local" = "local") {
  mockFeed(rssXml(items));
  return fetchFau(company, mode);
}

function hashId(identity: string): string {
  return `local_fau_${createHash("sha256").update(identity).digest("hex").slice(0, 16)}`;
}

describe("fetchFau normalization", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes a single-item feed with feed-only fields", async () => {
    const result = await runFetch([itemXml()]);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      id: "local_fau_wissenschaftlicher-mitarbeiter-m-w-d-93502672",
      title: "Wissenschaftlicher Mitarbeiter (m/w/d)",
      company: "FAU",
      sourceName: "FAU Jobs",
      location: "Unknown location",
      sourceLocation: "",
      country: "Unknown",
      countryCode: null,
      countryFlag: "🌍",
      workplaceType: "unknown",
      isRemote: false,
      mode: "local",
      url: BASE_FIELDS.link,
      postedAt: "2026-12-22T19:21:56.000Z",
      dateUnknown: false,
      description: "",
    });
    expect(result.jobs[0].employmentTypes).toEqual([]);
  });

  it("falls back to guid for the url and id when link is absent", async () => {
    const result = await runFetch([itemXml({ link: null })]);

    expect(result.jobs[0].url).toBe(BASE_FIELDS.guid);
    expect(result.jobs[0].id).toBe("local_fau_wissenschaftlicher-mitarbeiter-m-w-d-93502672");
  });

  it("decodes CDATA and XML entities while rejecting NUL and surrogate references", async () => {
    const result = await runFetch([
      itemXml({
        title: "<![CDATA[Tom &amp; Jerry]]>",
        link: "https://www.jobs.fau.de/jobs/cdata-role/",
        guid: "https://www.jobs.fau.de/jobs/cdata-role/",
      }),
      itemXml({
        title: "Caf&#233; &#x1F600; &lt;Dev&gt;",
        link: "https://www.jobs.fau.de/jobs/entity-role/",
        guid: "https://www.jobs.fau.de/jobs/entity-role/",
      }),
      itemXml({
        title: "Bad &#0; &#xD800; &#x110000;",
        link: "https://www.jobs.fau.de/jobs/bad-ref-role/",
        guid: "https://www.jobs.fau.de/jobs/bad-ref-role/",
      }),
    ]);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(3);
    expect(result.jobs.map((job) => job.title)).toEqual([
      "Tom & Jerry",
      "Café 😀 <Dev>",
      "Bad &#0; &#xD800; &#x110000;",
    ]);
  });

  it("keeps items with unparseable dates and marks postedAt unknown", async () => {
    const result = await runFetch([itemXml({ pubDate: "not a date" })]);

    expect(result.ok).toBe(true);
    expect(result.jobs[0].dateUnknown).toBe(true);
    expect(Number.isNaN(Date.parse(result.jobs[0].postedAt))).toBe(false);
  });

  it("preserves feed item order and the requested mode", async () => {
    const result = await runFetch(
      [
        itemXml({
          title: "First",
          link: "https://www.jobs.fau.de/jobs/first-role/",
          guid: "https://www.jobs.fau.de/jobs/first-role/",
        }),
        itemXml({
          title: "Second",
          link: "https://www.jobs.fau.de/jobs/second-role/",
          guid: "https://www.jobs.fau.de/jobs/second-role/",
        }),
        itemXml({
          title: "Third",
          link: "https://www.jobs.fau.de/jobs/third-role/",
          guid: "https://www.jobs.fau.de/jobs/third-role/",
        }),
      ],
      "global",
    );

    expect(result.rawCount).toBe(3);
    expect(result.jobs.map((job) => job.title)).toEqual(["First", "Second", "Third"]);
    expect(result.jobs.map((job) => job.id)).toEqual([
      "global_fau_first-role",
      "global_fau_second-role",
      "global_fau_third-role",
    ]);
  });
});

describe("fetchFau guards and identity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("deduplicates guid and link identities ignoring case and surrounding whitespace", async () => {
    const result = await runFetch([
      itemXml(),
      itemXml({ guid: `  ${BASE_FIELDS.guid.toUpperCase()}  `, title: "Duplicate guid" }),
      itemXml({
        title: "Link-only original",
        guid: null,
        link: "https://www.jobs.fau.de/jobs/link-only/",
      }),
      itemXml({
        title: "Link-only duplicate",
        guid: null,
        link: "  HTTPS://WWW.JOBS.FAU.DE/JOBS/LINK-ONLY/  ",
      }),
    ]);

    expect(result.rawCount).toBe(2);
    expect(result.jobs.map((job) => job.title)).toEqual([
      "Wissenschaftlicher Mitarbeiter (m/w/d)",
      "Link-only original",
    ]);
  });

  it("skips malformed items missing a title or both guid and link", async () => {
    const result = await runFetch([
      itemXml({ title: null }),
      itemXml({ title: "" }),
      itemXml({ guid: null, link: null }),
      itemXml({ title: "   ", guid: null, link: null }),
      "<item></item>",
      itemXml({
        title: "Valid role",
        link: "https://www.jobs.fau.de/jobs/valid-role/",
        guid: "https://www.jobs.fau.de/jobs/valid-role/",
      }),
    ]);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs[0].id).toBe("local_fau_valid-role");
  });

  it("accepts guid attributes and derives compact ids from jobs.fau.de slugs", async () => {
    const result = await runFetch([
      itemXml().replace("<guid>", '<guid isPermaLink="false">'),
      itemXml({
        title: "Bare host role",
        link: "https://jobs.fau.de/jobs/bare-host-role/",
        guid: "https://jobs.fau.de/jobs/bare-host-role/",
      }),
    ]);

    expect(result.jobs.map((job) => job.id)).toEqual([
      "local_fau_wissenschaftlicher-mitarbeiter-m-w-d-93502672",
      "local_fau_bare-host-role",
    ]);
  });

  it("hashes non-URL, unsafe-slug, and other-host identities with a trimmed lowercase digest", async () => {
    const longSlug = "a".repeat(101);
    const longUrl = `https://www.jobs.fau.de/jobs/${longSlug}/`;
    const otherUrl = "https://other.example/Jobs/Other-Host-Job";
    const result = await runFetch([
      itemXml({ title: "Non URL", guid: "job-12345", link: null }),
      itemXml({ title: "Unsafe slug", guid: longUrl, link: longUrl }),
      itemXml({ title: "Other host", guid: otherUrl, link: otherUrl }),
    ]);

    expect(result.rawCount).toBe(3);
    expect(result.jobs.map((job) => job.id)).toEqual([
      hashId("job-12345"),
      hashId(longUrl.toLowerCase()),
      hashId(otherUrl.toLowerCase()),
    ]);
    for (const job of result.jobs) {
      expect(job.id).toMatch(/^local_fau_[0-9a-f]{16}$/);
      expect(job.id).not.toContain("https://");
    }
  });
});

describe("fetchFau errors and wrong shapes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["HTML", "<html><body>blocked</body></html>"],
    ["JSON", '{"error":"blocked"}'],
    ["missing channel", '<rss version="2.0"></rss>'],
    ["missing rss", `<channel>${itemXml()}</channel>`],
    ["no items", rssXml([])],
  ])("reports %s as a wrong feed shape", async (_label, body) => {
    mockFeed(body);
    const result = await fetchFau(company, "local");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
  });

  it("rejects oversized feed bodies before parsing", async () => {
    mockFeed(`<rss><channel>${"x".repeat(2_000_010)}</channel></rss>`);
    const result = await fetchFau(company, "local");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
  });

  it("reports a non-ok HTTP status without jobs", async () => {
    mockFeed("", false, 503);
    const result = await fetchFau(company, "local");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toBe("HTTP 503");
  });

  it("reports a network failure without jobs", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const result = await fetchFau(company, "local");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toBe("Network/Timeout");
  });

  it("reports a feed body read failure without jobs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => {
          throw new Error("stream broke");
        },
      }),
    );
    const result = await fetchFau(company, "local");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("Failed to read FAU jobs feed: stream broke");
  });
});
