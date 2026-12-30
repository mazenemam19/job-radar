import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig } from "@/types";

const company: ATSConfig = {
  name: "AUTO1 Group",
  slug: "auto1group",
  country: "Germany",
  countryFlag: "🇩🇪",
  ats: "greenhouse",
};

function mockGreenhouseJobs(
  jobs: { id: number; title: string; locationName: string; officeNames: string[] }[],
) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () =>
        JSON.stringify({
          jobs: jobs.map((job) => ({
            id: job.id,
            title: job.title,
            location: { name: job.locationName },
            offices: job.officeNames.map((name) => ({ name, location: null })),
            absolute_url: `https://boards.greenhouse.io/auto1group/jobs/${job.id}`,
            updated_at: "2026-11-07T00:00:00Z",
            content: "<p>React and TypeScript</p>",
          })),
        }),
    }),
  );
}

describe("fetchGreenhouse structured locations", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses structured pipe locations only from the structured fields", async () => {
    const furthLocation = "DE Fürth 320|Hans-Vogel-Straße 125|90765|Fürth|Germany|Bavaria";
    mockGreenhouseJobs([
      { id: 6, title: "Frontend Engineer", locationName: furthLocation, officeNames: [] },
    ]);

    const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
    const result = await fetchGreenhouse(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: furthLocation,
      sourceLocation: furthLocation,
      city: "Fürth",
      country: "Germany",
      countryCode: "DE",
      countryFlag: "🇩🇪",
    });
  });

  it("keeps known non-German structured locations out of Germany on a Germany-branded board", async () => {
    const arnhemLocation = "NL Arnhem 2013|Conradweg 24|6827BZ|Arnhem|Netherlands|";
    mockGreenhouseJobs([
      { id: 7, title: "Account Manager", locationName: arnhemLocation, officeNames: [] },
    ]);

    const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
    const result = await fetchGreenhouse(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: arnhemLocation,
      sourceLocation: arnhemLocation,
      city: "Arnhem",
      country: "Netherlands",
      countryCode: "NL",
      countryFlag: "🇳🇱",
    });
  });
});
