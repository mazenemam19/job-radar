import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/sources/ats-utils", () => ({
  fetchGreenhouse: vi.fn(),
  fetchLever: vi.fn(),
  fetchAshby: vi.fn(),
  fetchWorkable: vi.fn(),
  fetchTeamtailor: vi.fn(),
  fetchBreezy: vi.fn(),
  fetchSmartRecruiters: vi.fn(),
  fetchBambooHR: vi.fn(),
  fetchRemotive: vi.fn(),
  fetchRemoteOk: vi.fn(),
  fetchHimalayas: vi.fn(),
  fetchArbeitnow: vi.fn(),
  fetchWeWorkRemotely: vi.fn(),
  fetchWorkingNomads: vi.fn(),
  fetchFau: vi.fn(),
}));

import * as atsUtils from "@/lib/sources/ats-utils";
import { fetchCompany } from "../ats-bridge";
import { canonicalPostingId } from "../canonical-posting-id";
import type { ATSCompanyRow } from "../types";

const NOW = new Date("2025-06-01T12:00:00.000Z").getTime();

function makeRow(overrides: Partial<ATSCompanyRow> = {}): ATSCompanyRow {
  return {
    id: "r1",
    name: "TestCo",
    ats: "greenhouse",
    slug: "testco",
    country: "GB",
    country_flag: "🇬🇧",
    city: null,
    pipeline_local: true,
    pipeline_global: false,
    is_active: true,
    is_featured: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("fetchCompany", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function mockFetchResponse(jobs: unknown[]) {
    (atsUtils.fetchGreenhouse as ReturnType<typeof vi.fn>).mockResolvedValue({ jobs });
  }

  it("normalizes jobs and tags them with the correct mode", async () => {
    const twoDaysAgo = new Date(NOW - 2 * 86_400_000).toISOString();
    mockFetchResponse([
      {
        id: "https://example.com/job/1",
        title: "Senior Engineer",
        postedAt: twoDaysAgo,
        isRemote: true,
      },
    ]);

    const result = await fetchCompany(makeRow(), "global");

    expect(result.error).toBeNull();
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].mode).toBe("global");
    expect(result.jobs[0].date_unknown).toBe(false);
  });

  it("derives the source company country from the catalog flag", async () => {
    mockFetchResponse([
      {
        id: "https://example.com/job/1",
        title: "Senior Engineer",
        postedAt: new Date(NOW - 2 * 86_400_000).toISOString(),
      },
    ]);

    const uk = await fetchCompany(makeRow(), "global");
    expect(uk.jobs[0].source_country_code).toBe("GB");

    const de = await fetchCompany(makeRow({ country: "Germany", country_flag: "🇩🇪" }), "global");
    expect(de.jobs[0].source_country_code).toBe("DE");
  });

  it("leaves the source country unknown for country-less sources", async () => {
    mockFetchResponse([
      {
        id: "https://example.com/job/1",
        title: "Senior Engineer",
        postedAt: new Date(NOW - 2 * 86_400_000).toISOString(),
      },
    ]);

    const result = await fetchCompany(makeRow({ country: "Global", country_flag: "🌍" }), "global");
    expect(result.jobs[0].source_country_code).toBeNull();
  });

  it("sets date_unknown when postedAt is near fetchedAt", async () => {
    mockFetchResponse([
      {
        id: "https://example.com/job/2",
        title: "Engineer",
        postedAt: "just now",
        isRemote: false,
      },
    ]);

    const result = await fetchCompany(makeRow(), "local");

    expect(result.jobs[0].date_unknown).toBe(true);
    expect(result.jobs[0].mode).toBe("local");
  });

  it("passes through description from fetcher", async () => {
    const desc = "<p>Some <strong>HTML</strong> content</p>";
    mockFetchResponse([
      {
        id: "https://example.com/job/3",
        title: "Developer",
        description: desc,
        postedAt: new Date(NOW - 86_400_000).toISOString(),
        isRemote: false,
      },
    ]);

    const result = await fetchCompany(makeRow(), "global");

    expect(result.jobs[0].description).toBe(desc);
  });

  it("returns empty jobs array with error on fetch failure", async () => {
    (atsUtils.fetchGreenhouse as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Network error"),
    );

    const result = await fetchCompany(makeRow(), "global");

    expect(result.error).toBe("Network error");
    expect(result.jobs).toHaveLength(0);
  });

  it("uses fallback company name when job has none", async () => {
    mockFetchResponse([
      {
        id: "https://example.com/job/4",
        title: "No Company Job",
        postedAt: "3 days ago",
        isRemote: false,
      },
    ]);

    const result = await fetchCompany(makeRow({ name: "FallbackCo" }), "global");

    expect(result.jobs[0].company).toBe("FallbackCo");
  });

  it("uses the posting's normalized country instead of the company's registered country", async () => {
    mockFetchResponse([
      {
        id: "local_gh_testco_5",
        title: "Frontend Engineer",
        location: "Erlangen, Germany",
        country: "Germany",
        countryFlag: "🇩🇪",
        countryCode: "DE",
        city: "Erlangen",
        workplaceType: "hybrid",
        employmentTypes: ["working_student"],
        languageRequirements: ["English"],
        languageEvidence: "English is our working language.",
        url: "https://jobs.example.com/5",
        description: "English is our working language.",
        postedAt: new Date(NOW - 86_400_000).toISOString(),
        isRemote: false,
        mode: "local",
      },
    ]);

    const result = await fetchCompany(makeRow({ country: "Egypt", country_flag: "🇪🇬" }), "local");

    expect(result.jobs[0]).toMatchObject({
      country: "Germany",
      country_flag: "🇩🇪",
      country_code: "DE",
      city: "Erlangen",
      workplace_type: "hybrid",
      employment_types: ["working_student"],
      language_requirements: ["English"],
    });
  });

  it("assigns a Workable job the canonical posting id from the shared identity helper", async () => {
    const url = "https://apply.workable.com/testco/j/abc123/";
    (atsUtils.fetchWorkable as ReturnType<typeof vi.fn>).mockResolvedValue({
      jobs: [
        {
          id: "global_workable_testco_abc123",
          title: "Engineer",
          url,
          description: "React TypeScript",
          postedAt: new Date(NOW - 86_400_000).toISOString(),
        },
      ],
    });

    const result = await fetchCompany(makeRow({ ats: "workable" }), "global");

    expect(result.jobs[0].id).toBe(
      canonicalPostingId("workable", "global_workable_testco_abc123", url),
    );
    expect(result.jobs[0].id).toBe(
      canonicalPostingId("workable", "local_workable_testco_abc123", url),
    );
    expect(result.jobs[0].id).toMatch(/^workable_[a-f0-9]{40}$/);
  });

  it("assigns a stable posting id when the same URL is fetched in both legacy modes", async () => {
    mockFetchResponse([
      {
        id: "mode_specific_id",
        title: "Engineer",
        location: "Berlin, Germany",
        url: "https://jobs.example.com/6/?utm_source=feed#apply",
        description: "React TypeScript",
        postedAt: new Date(NOW - 86_400_000).toISOString(),
        mode: "local",
      },
    ]);

    const local = await fetchCompany(makeRow(), "local");
    const global = await fetchCompany(makeRow(), "global");

    expect(local.jobs[0].id).toBe(global.jobs[0].id);
    expect(local.jobs[0].id).toMatch(/^greenhouse_[a-f0-9]{40}$/);
  });

  it("uses the provider job ID so query-string job IDs stay distinct", async () => {
    mockFetchResponse([
      {
        id: "local_gh_testco_123",
        title: "Engineer one",
        url: "https://careers.example.com/jobs?gh_jid=123",
        postedAt: new Date(NOW - 86_400_000).toISOString(),
      },
      {
        id: "local_gh_testco_124",
        title: "Engineer two",
        url: "https://careers.example.com/jobs?gh_jid=124",
        postedAt: new Date(NOW - 86_400_000).toISOString(),
      },
    ]);

    const local = await fetchCompany(makeRow(), "local");

    mockFetchResponse([
      {
        id: "global_gh_testco_123",
        title: "Engineer one",
        url: "https://careers.example.com/jobs?gh_jid=123",
        postedAt: new Date(NOW - 86_400_000).toISOString(),
      },
    ]);
    const global = await fetchCompany(makeRow(), "global");

    expect(local.jobs[0].id).toBe(global.jobs[0].id);
    expect(local.jobs[0].id).not.toBe(local.jobs[1].id);
  });

  it.each([
    ["lever", atsUtils.fetchLever],
    ["ashby", atsUtils.fetchAshby],
    ["workable", atsUtils.fetchWorkable],
    ["teamtailor", atsUtils.fetchTeamtailor],
    ["breezy", atsUtils.fetchBreezy],
    ["smartrecruiters", atsUtils.fetchSmartRecruiters],
    ["bamboohr", atsUtils.fetchBambooHR],
    ["remotive", atsUtils.fetchRemotive],
    ["remoteok", atsUtils.fetchRemoteOk],
    ["himalayas", atsUtils.fetchHimalayas],
    ["arbeitnow", atsUtils.fetchArbeitnow],
    ["weworkremotely", atsUtils.fetchWeWorkRemotely],
    ["workingnomads", atsUtils.fetchWorkingNomads],
    ["fau", atsUtils.fetchFau],
  ] as const)("dispatches %s rows to the matching fetcher", async (ats, fetcherMock) => {
    (fetcherMock as ReturnType<typeof vi.fn>).mockResolvedValue({ jobs: [] });

    await fetchCompany(makeRow({ ats }), "global");

    expect(fetcherMock).toHaveBeenCalledTimes(1);
    expect(atsUtils.fetchGreenhouse).not.toHaveBeenCalled();
  });

  it("returns an error for an unrecognized ATS type instead of throwing", async () => {
    const result = await fetchCompany(
      makeRow({ ats: "bogus-ats" as ATSCompanyRow["ats"] }),
      "global",
    );

    expect(result.error).toBe("Unknown ATS type: bogus-ats");
    expect(result.jobs).toHaveLength(0);
  });
});
