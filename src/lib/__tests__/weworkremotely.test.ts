import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig } from "@/types";

const company: ATSConfig = {
  name: "We Work Remotely",
  slug: "weworkremotely",
  country: "Worldwide",
  countryFlag: "🌍",
  ats: "weworkremotely",
};

const BASE_FIELDS = {
  title: "Acme GmbH: Senior React Engineer",
  region: "Germany",
  country: "",
  state: "",
  skills: "React, TypeScript",
  category: "Front-End Programming",
  type: "Full-Time",
  description:
    "&lt;p&gt;Build &lt;strong&gt;React&lt;/strong&gt; and TypeScript interfaces.&lt;/p&gt;",
  pubDate: "Mon, 28 Dec 2026 12:40:32 +0000",
  expires_at: "Wed, 27 Jan 2027 12:40:32 +0000",
  guid: "https://weworkremotely.com/remote-jobs/acme-gmbh-senior-react-engineer",
  link: "https://weworkremotely.com/remote-jobs/acme-gmbh-senior-react-engineer?utm_source=rss&amp;utm_medium=feed",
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
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>We Work Remotely</title><ttl>60</ttl>${items.join("")}</channel></rss>`;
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

async function runFetch(items: string[], mode: "global" | "local" = "global") {
  mockFeed(rssXml(items));
  const { fetchWeWorkRemotely } = await import("../sources/ats/weworkremotely");
  return fetchWeWorkRemotely(company, mode);
}

describe("fetchWeWorkRemotely normalization", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes a positive listing, splitting company/role and appending category/skills", async () => {
    const result = await runFetch([itemXml()]);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      id: "global_weworkremotely_acme-gmbh-senior-react-engineer",
      title: "Senior React Engineer",
      company: "Acme GmbH",
      location: "Germany",
      city: null,
      country: "Germany",
      countryCode: "DE",
      countryFlag: "🇩🇪",
      workplaceType: "remote",
      isRemote: true,
      mode: "global",
      url: "https://weworkremotely.com/remote-jobs/acme-gmbh-senior-react-engineer?utm_source=rss&utm_medium=feed",
      postedAt: "2026-12-28T12:40:32.000Z",
      dateUnknown: false,
    });
    expect(result.jobs[0].employmentTypes).toContain("full_time");
    expect(result.jobs[0].description).toContain("Build React and TypeScript interfaces.");
    expect(result.jobs[0].description).toContain("Category: Front-End Programming");
    expect(result.jobs[0].description).toContain("Skills: React, TypeScript");
    expect(result.jobs[0].description).not.toContain("<strong>");
  });

  it("maps an unrestricted region to Worldwide and ignores company HQ state", async () => {
    const result = await runFetch([
      itemXml({ region: "Anywhere in the World", country: "Germany", state: "California" }),
    ]);

    expect(result.jobs[0].location).toBe("Worldwide");
    expect(result.jobs[0].countryCode ?? null).toBeNull();
    expect(result.jobs[0].city ?? null).toBeNull();
    expect(result.jobs[0].workplaceType).toBe("remote");
  });

  it("passes a restricted region through without state noise", async () => {
    const result = await runFetch([
      itemXml({ region: "USA Only", country: "", state: "California" }),
    ]);

    expect(result.jobs[0].location).toBe("USA Only");
    expect(result.jobs[0].workplaceType).toBe("remote");
  });

  it("decodes XML entities and CDATA in titles and descriptions", async () => {
    const result = await runFetch([
      itemXml({
        title: "<![CDATA[Tom & Jerry: Lead Engineer]]>",
        description: "<![CDATA[<p>Build <strong>React</strong> &amp; TypeScript.</p>]]>",
        region: "USA Only",
        country: "",
        state: "",
        skills: "",
      }),
      itemXml({
        guid: "https://weworkremotely.com/remote-jobs/cafe-dev",
        link: "https://weworkremotely.com/remote-jobs/cafe-dev",
        title: "Caf&#233; &#x1F600;: Senior &lt;Dev&gt;",
        description: "&lt;p&gt;Ship &amp;amp; iterate&lt;/p&gt;",
        expires_at: "",
        region: "USA Only",
        country: "",
        state: "",
      }),
    ]);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(2);
    expect(result.jobs[0]).toMatchObject({
      company: "Tom & Jerry",
      title: "Lead Engineer",
      location: "USA Only",
    });
    expect(result.jobs[0].description).toContain("Build React & TypeScript.");
    expect(result.jobs[0].description).not.toContain("Skills:");
    expect(result.jobs[1].company).toBe("Café 😀");
    expect(result.jobs[1].title).toBe("Senior <Dev>");
    expect(result.jobs[1].description).toContain("Ship & iterate");
  });

  it("maps the Contract type through employment inference", async () => {
    const result = await runFetch([
      itemXml({
        type: "Contract",
        guid: "https://weworkremotely.com/remote-jobs/contract-role",
        link: "https://weworkremotely.com/remote-jobs/contract-role",
      }),
    ]);

    expect(result.jobs[0].employmentTypes).toContain("contract");
  });

  it("falls back to the board name and full title when there is no colon", async () => {
    const result = await runFetch([itemXml({ title: "Freelance Designer" })]);

    expect(result.jobs[0].company).toBe("We Work Remotely");
    expect(result.jobs[0].title).toBe("Freelance Designer");
  });
});

describe("fetchWeWorkRemotely guards and identity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("drops listings past expires_at and keeps an unparseable expiry", async () => {
    const past = new Date(Date.now() - 60_000).toUTCString();
    const future = new Date(Date.now() + 86_400_000).toUTCString();
    const result = await runFetch([
      itemXml({ guid: "https://weworkremotely.com/remote-jobs/expired", expires_at: past }),
      itemXml({ guid: "https://weworkremotely.com/remote-jobs/live", expires_at: future }),
      itemXml({
        guid: "https://weworkremotely.com/remote-jobs/bad-expiry",
        expires_at: "not a date",
      }),
    ]);

    expect(result.rawCount).toBe(2);
    expect(result.jobs).toHaveLength(2);
    expect(result.jobs.map((job) => job.id)).toContain("global_weworkremotely_bad-expiry");
  });

  it("deduplicates items by guid ignoring case and surrounding whitespace", async () => {
    const result = await runFetch([
      itemXml(),
      itemXml({
        guid: `  ${BASE_FIELDS.guid.toUpperCase()}  `,
        title: "Acme GmbH: Duplicate",
      }),
    ]);

    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].title).toBe("Senior React Engineer");
  });

  it("skips items missing a title or both guid and link", async () => {
    const result = await runFetch([
      itemXml({ title: null }),
      itemXml({ title: "" }),
      itemXml({ guid: null, link: null }),
      itemXml({
        guid: "https://weworkremotely.com/remote-jobs/valid-one",
        link: "https://weworkremotely.com/remote-jobs/valid-one",
      }),
    ]);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs[0].id).toBe("global_weworkremotely_valid-one");
  });

  it("uses guid for the url when link is absent", async () => {
    const result = await runFetch([
      itemXml({
        guid: "https://weworkremotely.com/remote-jobs/guid-only",
        link: null,
      }),
    ]);

    expect(result.jobs[0].url).toBe("https://weworkremotely.com/remote-jobs/guid-only");
    expect(result.jobs[0].id).toBe("global_weworkremotely_guid-only");
  });

  it("hashes a non-URL guid into a short deterministic fallback id", async () => {
    const result = await runFetch([
      itemXml({
        guid: "job-12345",
        link: "https://weworkremotely.com/remote-jobs/job-12345",
      }),
    ]);

    expect(result.jobs[0].id).toMatch(/^global_weworkremotely_[0-9a-f]{16}$/);
    expect(result.jobs[0].id).not.toContain("https://");
  });

  it("accepts guid attributes and hashes guids from other hosts", async () => {
    const result = await runFetch([
      itemXml().replace("<guid>", '<guid isPermaLink="false">'),
      itemXml({
        guid: "https://other.example/remote-jobs/other-host-job",
        link: "https://other.example/remote-jobs/other-host-job",
      }),
    ]);

    expect(result.jobs[0].id).toBe("global_weworkremotely_acme-gmbh-senior-react-engineer");
    expect(result.jobs[1].id).toMatch(/^global_weworkremotely_[0-9a-f]{16}$/);
  });

  it("keeps items with unparseable dates and marks postedAt unknown", async () => {
    const result = await runFetch([
      itemXml({ pubDate: "not a date", expires_at: "also not a date" }),
    ]);

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs[0].dateUnknown).toBe(true);
    expect(Number.isNaN(Date.parse(result.jobs[0].postedAt))).toBe(false);
  });
});

describe("fetchWeWorkRemotely errors", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports an HTML page as a wrong feed shape", async () => {
    mockFeed("<html><body>blocked</body></html>");

    const { fetchWeWorkRemotely } = await import("../sources/ats/weworkremotely");
    const result = await fetchWeWorkRemotely(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
  });

  it("reports a JSON body as a wrong feed shape", async () => {
    mockFeed('{"error":"blocked"}');

    const { fetchWeWorkRemotely } = await import("../sources/ats/weworkremotely");
    const result = await fetchWeWorkRemotely(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
  });

  it("reports an RSS channel with no items as a wrong feed shape", async () => {
    mockFeed(rssXml([]));

    const { fetchWeWorkRemotely } = await import("../sources/ats/weworkremotely");
    const result = await fetchWeWorkRemotely(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
  });

  it("rejects oversized feed bodies before parsing", async () => {
    mockFeed(`<rss><channel>${"x".repeat(2_000_010)}</channel></rss>`);

    const { fetchWeWorkRemotely } = await import("../sources/ats/weworkremotely");
    const result = await fetchWeWorkRemotely(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toContain("shape");
  });

  it("reports a non-ok HTTP status without jobs", async () => {
    mockFeed("", false, 503);

    const { fetchWeWorkRemotely } = await import("../sources/ats/weworkremotely");
    const result = await fetchWeWorkRemotely(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.error).toBe("HTTP 503");
  });
});
