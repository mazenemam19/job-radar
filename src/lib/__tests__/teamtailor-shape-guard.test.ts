import { describe, it, expect, vi, afterEach } from "vitest";
import type { ATSConfig } from "@/types";

const baseCompany: ATSConfig = {
  name: "Yodo1",
  slug: "yodo1",
  country: "US",
  countryFlag: "🇺🇸",
  ats: "teamtailor",
};

function mockJsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify(body),
  };
}

describe("fetchTeamtailor — response-shape guard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns a clean error instead of crashing when valid JSON has neither `data` nor `items`", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockJsonResponse({ meta: { ok: true } })));

    const { fetchTeamtailor } = await import("../sources/ats/teamtailor");
    const result = await fetchTeamtailor(baseCompany, "global");

    expect(result.ok).toBe(false);
    expect(result.error).toBe("Unexpected response shape: missing `data` or `items` array");
    expect(result.jobs).toEqual([]);
  });

  it("processes JSON Feed's `items[]` shape (confirmed live: Full Fabric)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        mockJsonResponse({
          version: "https://jsonfeed.org/version/1.1",
          title: "Full Fabric Jobs",
          items: [
            {
              id: "42",
              url: "https://fullfabricspoonsixlimited.teamtailor.com/jobs/42",
              title: "Technical Product Marketing Manager",
              content_html: "<p>desc</p>",
              date_published: "2026-06-01T00:00:00Z",
              _jobposting: {
                jobLocation: { address: { addressLocality: "London", addressCountry: "UK" } },
              },
            },
          ],
        }),
      ),
    );

    const { fetchTeamtailor } = await import("../sources/ats/teamtailor");
    const result = await fetchTeamtailor(
      { ...baseCompany, name: "Full Fabric", slug: "fullfabricspoonsixlimited" },
      "global",
    );

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].title).toBe("Technical Product Marketing Manager");
    expect(result.jobs[0].location).toBe("London, UK");
  });

  it("keeps a missing posting location unknown instead of using the company headquarters", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        mockJsonResponse({
          items: [
            {
              id: "1",
              url: "https://example.teamtailor.com/jobs/1",
              title: "Engineer",
              content_html: "<p>desc</p>",
              date_published: "2026-06-01T00:00:00Z",
            },
          ],
        }),
      ),
    );

    const { fetchTeamtailor } = await import("../sources/ats/teamtailor");
    const result = await fetchTeamtailor(
      { ...baseCompany, city: "Remote", country: "US" },
      "global",
    );

    expect(result.ok).toBe(true);
    expect(result.jobs[0].location).toBe("Unknown location");
    expect(result.jobs[0].country).toBe("Unknown");
  });

  it("still processes jobs normally when `data` is a proper array", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        mockJsonResponse({
          data: [
            {
              id: "1",
              attributes: {
                title: "Engineer",
                "location-name": "Remote",
                "external-url": "https://example.com/jobs/1",
                "published-at": "2026-01-01",
                "body-html": "<p>desc</p>",
              },
            },
          ],
        }),
      ),
    );

    const { fetchTeamtailor } = await import("../sources/ats/teamtailor");
    const result = await fetchTeamtailor(baseCompany, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
  });
});
