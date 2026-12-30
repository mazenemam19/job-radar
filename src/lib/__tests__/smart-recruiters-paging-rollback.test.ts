import { describe, it, expect, vi } from "vitest";
import {
  jsonResponse,
  listResponse,
  listing,
  liveShapedDetail,
  pagedListResponse,
  runFetch,
} from "./smart-recruiters-fixtures";
import {
  freshKnownRows,
  itemsFor,
  runFetchLong,
  setupPagingTestLifecycle,
} from "./smart-recruiters-paging-helpers";
import { isoOffset, knownKey, seedKnown } from "./smart-recruiters-reuse-helpers";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

setupPagingTestLifecycle(() => mockDb.from.mockReset());

describe("SmartRecruiters paging rollback", () => {
  it("rolls back to first-page enumeration with SMARTRECRUITERS_PAGING_DISABLED=1 while preserving reuse and safeguards", async () => {
    process.env.SMARTRECRUITERS_PAGING_DISABLED = "1";
    const items = itemsFor(250);
    await seedKnown(mockDb, freshKnownRows(100));
    const oldAt = isoOffset(-60 * 60 * 1000);
    const listUrls: string[] = [];
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) {
        listUrls.push(url);
        return Promise.resolve(pagedListResponse(items, url));
      }
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });
    const { isSmartRecruitersPagingEnabled } = await import("../sources/ats/smart-recruiters");

    expect(isSmartRecruitersPagingEnabled()).toBe(false);
    expect(isSmartRecruitersPagingEnabled("1")).toBe(false);
    expect(isSmartRecruitersPagingEnabled("0")).toBe(true);
    expect(isSmartRecruitersPagingEnabled("")).toBe(true);

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.jobs).toHaveLength(100);
    expect(detailCalls).toEqual([]);
    expect(listUrls).toHaveLength(1);
    expect(new URL(listUrls[0]).searchParams.get("limit")).toBe("100");
    expect(new URL(listUrls[0]).searchParams.get("offset")).toBe("0");
    expect(result.warnings?.[0]).toContain(
      "listed=100 returned=100 total=250 pages=1 state=deferred reason=paging-disabled",
    );
    expect(result.warnings?.[0]).toContain(
      "listed=100 hydrated=0 staleFallback=0 failed=0 deferred=0 blankInvalid=0 cacheReused=100",
    );
    expect(result.warnings?.[0]).toContain("detailRequests=0");
    const { getKnownSmartRecruitersJob } = await import("../sources/ats/known-jobs");
    expect(getKnownSmartRecruitersJob(knownKey("job-0"))).toEqual({
      description: "Known description 0",
      hydratedAt: oldAt,
    });
  });

  it("treats a paging-disabled first page covering totalFound as complete", async () => {
    process.env.SMARTRECRUITERS_PAGING_DISABLED = "1";
    await seedKnown(mockDb, freshKnownRows(2));
    const items = itemsFor(2);
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(pagedListResponse(items, url));
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetchLong(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.warnings?.[0]).toContain("listed=2 returned=2 total=2 pages=1 state=complete");
    expect(result.warnings?.[0]).not.toContain("reason=paging-disabled");
  });
});

describe("SmartRecruiters bounded list metadata", () => {
  it("maps live employment id/label and location remote/hybrid metadata without changing known text or age", async () => {
    const oldAt = isoOffset(-60 * 60 * 1000);
    await seedKnown(mockDb, [
      {
        id: knownKey("meta-remote"),
        description: "Stored remote description",
        description_hydrated_at: oldAt,
      },
      {
        id: knownKey("meta-hybrid"),
        description: "Stored hybrid description",
        description_hydrated_at: oldAt,
      },
    ]);
    const items = [
      listing("meta-remote", {
        name: "Remote Full-time",
        location: { fullLocation: "Sydney, NSW, Australia", remote: true, hybrid: false },
        typeOfEmployment: { id: "permanent", label: "Full-time" },
      }),
      listing("meta-hybrid", {
        name: "Hybrid Contract",
        location: { fullLocation: "Melbourne, VIC, Australia", remote: false, hybrid: true },
        typeOfEmployment: { id: "contract" },
      }),
    ];
    const detailCalls: string[] = [];
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse(items));
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(true);
    expect(detailCalls).toEqual([]);
    expect(result.jobs).toHaveLength(2);
    const remoteJob = result.jobs.find((job) => job.url.endsWith("/meta-remote"));
    const hybridJob = result.jobs.find((job) => job.url.endsWith("/meta-hybrid"));
    expect(remoteJob?.workplaceType).toBe("remote");
    expect(remoteJob?.isRemote).toBe(true);
    expect(remoteJob?.employmentTypes).toContain("full_time");
    expect(remoteJob?.description).toBe("Stored remote description");
    expect(hybridJob?.workplaceType).toBe("hybrid");
    expect(hybridJob?.isRemote).toBe(false);
    expect(hybridJob?.employmentTypes).toContain("contract");
    expect(hybridJob?.description).toBe("Stored hybrid description");

    const { getKnownSmartRecruitersJob } = await import("../sources/ats/known-jobs");
    expect(getKnownSmartRecruitersJob(knownKey("meta-remote"))).toEqual({
      description: "Stored remote description",
      hydratedAt: oldAt,
    });
    expect(getKnownSmartRecruitersJob(knownKey("meta-hybrid"))).toEqual({
      description: "Stored hybrid description",
      hydratedAt: oldAt,
    });
  });
});
