import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig, RemoteOkFeedNotice, RemoteOkJob } from "@/types";

const company: ATSConfig = {
  name: "RemoteOK",
  slug: "remoteok",
  country: "Worldwide",
  countryFlag: "🌍",
  ats: "remoteok",
};

const legalNotice: RemoteOkFeedNotice = {
  last_updated: 1798569902,
  legal:
    "API Terms of Service: Please link back to the URL on Remote OK and mention Remote OK as a source.",
};

function mockRemoteOkFeed(entries: Array<RemoteOkJob | RemoteOkFeedNotice>) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify(entries),
    }),
  );
}

function makeFeedJob(overrides: Partial<RemoteOkJob> = {}): RemoteOkJob {
  return {
    id: "1139560",
    slug: "remote-senior-react-engineer-acme-1139560",
    date: "2026-12-28T19:40:15+00:00",
    company: "Acme GmbH",
    position: "Senior React Engineer",
    tags: ["react", "typescript"],
    description: "<p>Build <strong>React</strong> and TypeScript interfaces.</p>",
    location: "Germany",
    apply_url: "https://remoteOK.com/remote-jobs/remote-senior-react-engineer-acme-1139560",
    url: "https://remoteOK.com/remote-jobs/remote-senior-react-engineer-acme-1139560",
    salary_min: 0,
    salary_max: 0,
    ...overrides,
  };
}

describe("fetchRemoteOk", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("skips the legal-notice element and normalizes a positive listing", async () => {
    mockRemoteOkFeed([legalNotice, makeFeedJob()]);

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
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
      url: "https://remoteOK.com/remote-jobs/remote-senior-react-engineer-acme-1139560",
    });
    expect(result.jobs[0].description).toContain("Tags: react, typescript");
  });

  it("leaves a listing without a location unresolved", async () => {
    mockRemoteOkFeed([legalNotice, makeFeedJob({ location: "" })]);

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].location).toBe("Unknown location");
    expect(result.jobs[0].countryCode).toBeNull();
    expect(result.jobs[0].workplaceType).toBe("remote");
  });

  it("emits duplicate listings with identical ids so ingestion stays idempotent", async () => {
    const job = makeFeedJob();
    mockRemoteOkFeed([legalNotice, job, { ...job, description: "<p>Same listing, re-listed</p>" }]);

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.rawCount).toBe(2);
    expect(result.jobs).toHaveLength(2);
    expect(result.jobs[0].id).toBe(result.jobs[1].id);
  });

  it("keeps a regional restriction as the location and stays remote", async () => {
    mockRemoteOkFeed([legalNotice, makeFeedJob({ location: "US Only" })]);

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].location).toBe("US Only");
    expect(result.jobs[0].workplaceType).toBe("remote");
  });

  it("falls back to apply_url and a URL-derived id when url/id are missing", async () => {
    mockRemoteOkFeed([
      legalNotice,
      makeFeedJob({ id: "", url: "   ", apply_url: "https://remoteOK.com/remote-jobs/apply-only" }),
    ]);

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0].url).toBe("https://remoteOK.com/remote-jobs/apply-only");
    expect(result.jobs[0].id).toContain("remoteok_https://remoteOK.com/remote-jobs/apply-only");
    expect(result.jobs[0].id).not.toContain("undefined");
  });

  it("skips malformed entries (null, missing or whitespace-only position)", async () => {
    mockRemoteOkFeed([
      legalNotice,
      null as unknown as RemoteOkJob,
      { ...makeFeedJob(), position: "   " },
      makeFeedJob(),
    ]);

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.ok).toBe(true);
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
  });

  it("reports a non-array feed response as a shape error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => JSON.stringify({ error: "blocked" }),
      }),
    );

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toContain("shape");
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

    const { fetchRemoteOk } = await import("../sources/ats/remoteok");
    const result = await fetchRemoteOk(company, "global");

    expect(result.ok).toBe(false);
    expect(result.jobs).toEqual([]);
    expect(result.error).toBeTruthy();
  });
});
