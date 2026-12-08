import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig, RemotiveJob } from "@/types";

const company: ATSConfig = {
  name: "Remotive",
  slug: "remotive",
  country: "Worldwide",
  countryFlag: "🌍",
  ats: "remotive",
};

function mockRemotiveFeed(jobs: RemotiveJob[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify({ "job-count": jobs.length, jobs }),
    }),
  );
}

function makeFeedJob(overrides: Partial<RemotiveJob> = {}): RemotiveJob {
  return {
    id: 2091045,
    url: "https://remotive.com/remote-jobs/information-technology/senior-react-engineer-2091045",
    title: "Senior React Engineer",
    company_name: "Acme GmbH",
    category: "Software Development",
    tags: ["react", "typescript"],
    job_type: "full_time",
    publication_date: "2026-12-07T01:10:52",
    candidate_required_location: "Germany",
    salary: "$80,000 - $100,000",
    description: "<p>Build <strong>React</strong> and TypeScript interfaces.</p>",
    ...overrides,
  };
}

describe("fetchRemotive", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes a positive listing: location, company, employment, skills, link-back URL", async () => {
    mockRemotiveFeed([makeFeedJob()]);

    const { fetchRemotive } = await import("../sources/ats/remotive");
    const result = await fetchRemotive(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs[0]).toMatchObject({
      location: "Germany",
      city: null,
      country: "Germany",
      countryCode: "DE",
      countryFlag: "🇩🇪",
      company: "Acme GmbH",
      workplaceType: "remote",
      isRemote: true,
      mode: "global",
      url: "https://remotive.com/remote-jobs/information-technology/senior-react-engineer-2091045",
    });
    expect(result.jobs[0].employmentTypes).toContain("full_time");
    expect(result.jobs[0].description).toContain("Skills: react, typescript");
  });

  it("leaves a listing without a geographic restriction unresolved", async () => {
    mockRemotiveFeed([makeFeedJob({ candidate_required_location: undefined })]);

    const { fetchRemotive } = await import("../sources/ats/remotive");
    const result = await fetchRemotive(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].location).toBe("Unknown location");
    expect(result.jobs[0].countryCode).toBeNull();
    // Remote is the board's premise, not the listing's location string.
    expect(result.jobs[0].workplaceType).toBe("remote");
  });

  it("emits duplicate listings with identical ids so ingestion stays idempotent", async () => {
    const job = makeFeedJob();
    mockRemotiveFeed([job, { ...job, description: "<p>Same listing, re-listed</p>" }]);

    const { fetchRemotive } = await import("../sources/ats/remotive");
    const result = await fetchRemotive(company, "global");

    expect(result.rawCount).toBe(2);
    expect(result.jobs).toHaveLength(2);
    expect(result.jobs[0].id).toBe(result.jobs[1].id);
  });

  it("keeps a regional restriction as the location and stays remote", async () => {
    mockRemotiveFeed([makeFeedJob({ candidate_required_location: "USA", job_type: undefined })]);

    const { fetchRemotive } = await import("../sources/ats/remotive");
    const result = await fetchRemotive(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].location).toBe("USA");
    expect(result.jobs[0].workplaceType).toBe("remote");
  });

  it("reports a failed feed fetch without jobs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => "",
      }),
    );

    const { fetchRemotive } = await import("../sources/ats/remotive");
    const result = await fetchRemotive(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toBeTruthy();
  });
});
