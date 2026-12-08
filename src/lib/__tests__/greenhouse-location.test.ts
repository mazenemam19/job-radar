import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig } from "@/types";

const company: ATSConfig = {
  name: "Acme",
  slug: "acme",
  country: "FR",
  countryFlag: "🇫🇷",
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
            absolute_url: `https://boards.greenhouse.io/acme/jobs/${job.id}`,
            updated_at: "2026-11-07T00:00:00Z",
            content: "<p>React and TypeScript</p>",
          })),
        }),
    }),
  );
}

async function fetchAcme(mode: "local" | "global") {
  const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
  return fetchGreenhouse(company, mode);
}

describe("fetchGreenhouse location normalization", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("preserves a Remote office as a remote Germany posting", async () => {
    mockGreenhouseJobs([
      {
        id: 1,
        title: "Frontend Engineer",
        locationName: "Germany",
        officeNames: ["Remote"],
      },
    ]);

    const result = await fetchAcme("local");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Germany",
      countryCode: "DE",
      countryFlag: "🇩🇪",
      workplaceType: "remote",
      mode: "global",
      isRemote: true,
    });
  });

  it("prioritizes a posting location over a non-geographic board office", async () => {
    mockGreenhouseJobs([
      {
        id: 2,
        title: "Frontend Engineer (Intern)",
        locationName: "Bremen, Germany",
        officeNames: ["Constructor TECH"],
      },
    ]);

    const result = await fetchAcme("global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Bremen, Germany",
      city: "Bremen",
      country: "Germany",
      countryCode: "DE",
    });
  });

  it("falls back to office names when the board location is arrangement-only", async () => {
    mockGreenhouseJobs([
      {
        id: 3,
        title: "Software Engineer Intern (2027)",
        locationName: "In-Office",
        officeNames: ["Lisbon, Portugal"],
      },
    ]);

    const result = await fetchAcme("global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Lisbon, Portugal",
      city: "Lisbon",
      country: "Portugal",
      countryCode: "PT",
    });
  });

  it("falls back to office names when the board location is a placeholder", async () => {
    mockGreenhouseJobs([
      {
        id: 4,
        title: "Frontend Engineer, Payments & Risk",
        locationName: "N/A",
        officeNames: ["US"],
      },
    ]);

    const result = await fetchAcme("global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "US",
      countryCode: "US",
    });
  });

  it("keeps the Remote fallback when arrangement-only names are all that exist", async () => {
    mockGreenhouseJobs([
      {
        id: 5,
        title: "Distributed Engineer",
        locationName: "Hybrid",
        officeNames: ["Remote"],
      },
    ]);

    const result = await fetchAcme("global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Remote",
      workplaceType: "remote",
      isRemote: true,
    });
  });
});
