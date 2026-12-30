import { it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ATSCompanyRow } from "../types";
import { canonicalPostingId } from "../canonical-posting-id";
import {
  ADVANCE_MS,
  baseCompany,
  jsonResponse,
  listResponse,
  listing,
  liveShapedDetail,
  runFetch,
} from "./smart-recruiters-fixtures";
import {
  REUSE_NOW,
  REUSE_SLUG,
  REUSE_TTL_MS,
  isoOffset,
  knownKey,
  postingUrl,
  seedKnown,
} from "./smart-recruiters-reuse-helpers";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(REUSE_NOW);
  delete process.env.SMARTRECRUITERS_REUSE_DISABLED;
  mockDb.from.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  delete process.env.SMARTRECRUITERS_REUSE_DISABLED;
});

it("reuses fresh known text with zero detail calls and current list metadata under one canonical identity", async () => {
  await seedKnown(mockDb, [
    {
      id: knownKey("1"),
      description: "Stored known description",
      description_hydrated_at: isoOffset(-60 * 60 * 1000),
    },
  ]);

  const detailCalls: string[] = [];
  const listCalls: string[] = [];
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (!url.includes("/postings/")) {
      listCalls.push(url);
      return Promise.resolve(
        listResponse([
          listing("1", {
            name: "Updated Senior Engineer",
            location: { fullLocation: "Melbourne, VIC, Australia" },
            releasedDate: "2026-12-29T09:00:00.000Z",
            typeOfEmployment: { id: "contract", label: "Contract" },
            workplaceType: "remote",
          }),
        ]),
      );
    }
    detailCalls.push(url);
    return Promise.resolve(jsonResponse(liveShapedDetail()));
  });
  vi.stubGlobal("fetch", fetchMock);

  const { fetchCompany } = await import("../ats-bridge");
  const row: ATSCompanyRow = {
    id: "company-1",
    name: "Lendi Group",
    ats: "smartrecruiters",
    slug: REUSE_SLUG,
    country: "Australia",
    country_flag: "🇦🇺",
    city: null,
    pipeline_local: true,
    pipeline_global: false,
    is_active: true,
    is_featured: false,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
  const pending = fetchCompany(row, "local");
  await vi.advanceTimersByTimeAsync(ADVANCE_MS);
  const result = await pending;

  expect(result.error).toBeNull();
  expect(listCalls).toHaveLength(1);
  expect(detailCalls).toEqual([]);
  expect(result.jobs).toHaveLength(1);
  const job = result.jobs[0];
  expect(job.id).toBe(knownKey("1"));
  expect(job.id).toBe(
    canonicalPostingId("smartrecruiters", "global_sr_LendiGroup1_1", postingUrl("1")),
  );
  expect(job.title).toBe("Updated Senior Engineer");
  expect(job.location).toContain("Melbourne");
  expect(job.posted_at).toBe("2026-12-29T09:00:00.000Z");
  expect(job.mode).toBe("global");
  expect(job.employment_types).toContain("contract");
  expect(job.description).toBe("Stored known description");
  expect(result.warnings?.[0]).toContain(
    "listed=1 hydrated=0 staleFallback=0 failed=0 deferred=0 blankInvalid=0 cacheReused=1",
  );
  expect(result.warnings?.[0]).toContain("fresh known descriptions reused without detail requests");

  const { getKnownSmartRecruitersJob } = await import("../sources/ats/known-jobs");
  expect(getKnownSmartRecruitersJob(knownKey("1"))).toEqual({
    description: "Stored known description",
    hydratedAt: isoOffset(-60 * 60 * 1000),
  });
});

it("hydrates unseen, blank, null-age, exact-boundary, expired and failed-hydration postings", async () => {
  const boundaryAt = new Date(REUSE_NOW.getTime() - REUSE_TTL_MS).toISOString();
  const expiredAt = new Date(REUSE_NOW.getTime() - REUSE_TTL_MS - 1).toISOString();
  await seedKnown(mockDb, [
    {
      id: knownKey("fresh"),
      description: "Fresh known",
      description_hydrated_at: isoOffset(-60 * 60 * 1000),
    },
    {
      id: knownKey("blank"),
      description: "   ",
      description_hydrated_at: isoOffset(-60 * 60 * 1000),
    },
    {
      id: knownKey("nullage"),
      description: "Null age known",
      description_hydrated_at: null,
    },
    {
      id: knownKey("boundary"),
      description: "Boundary known",
      description_hydrated_at: boundaryAt,
    },
    {
      id: knownKey("expired"),
      description: "Expired known",
      description_hydrated_at: expiredAt,
    },
    {
      id: knownKey("failed"),
      description: "Failed hydration known",
      description_hydrated_at: null,
    },
  ]);
  const ids = ["fresh", "blank", "nullage", "boundary", "expired", "failed"];
  const detailIds: string[] = [];
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (!url.includes("/postings/"))
      return Promise.resolve(listResponse(ids.map((id) => listing(id))));
    detailIds.push(url.split("/").pop() ?? "");
    return Promise.resolve(jsonResponse(liveShapedDetail()));
  });

  const result = await runFetch(fetchMock);

  expect(result.ok).toBe(true);
  expect(result.rawCount).toBe(6);
  expect(result.jobs).toHaveLength(6);
  expect(detailIds.sort()).toEqual(["blank", "boundary", "expired", "failed", "nullage"]);
  expect(result.jobs.find((job) => job.description === "Fresh known")).toBeDefined();
  expect(result.jobs.filter((job) => job.description.includes("Job Description\n"))).toHaveLength(
    5,
  );
  expect(result.warnings?.[0]).toContain(
    "listed=6 hydrated=5 staleFallback=0 failed=0 deferred=0 blankInvalid=0 cacheReused=1",
  );

  const { getKnownSmartRecruitersJob } = await import("../sources/ats/known-jobs");
  expect(getKnownSmartRecruitersJob(knownKey("fresh"))).toEqual({
    description: "Fresh known",
    hydratedAt: isoOffset(-60 * 60 * 1000),
  });
  for (const id of ["blank", "nullage", "boundary", "expired", "failed"]) {
    const entry = getKnownSmartRecruitersJob(knownKey(id));
    expect(entry?.description).toContain("Job Description\n");
    expect(Date.parse(entry?.hydratedAt ?? "")).toBeGreaterThan(REUSE_NOW.getTime());
  }
});

it("advances the timestamp only for validated nonempty text and preserves prior text and age on failure or blank output", async () => {
  const staleAt = isoOffset(-10 * 24 * 60 * 60 * 1000);
  await seedKnown(mockDb, [
    {
      id: knownKey("1"),
      description: "Prior good description",
      description_hydrated_at: staleAt,
    },
  ]);
  let phase = 1;
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
    if (phase === 1) return Promise.resolve(jsonResponse({ error: "gone" }, 404));
    if (phase === 2) return Promise.resolve(jsonResponse({ jobAd: { sections: {} } }));
    return Promise.resolve(jsonResponse(liveShapedDetail()));
  });
  vi.stubGlobal("fetch", fetchMock);
  const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
  const { getKnownSmartRecruitersJob } = await import("../sources/ats/known-jobs");

  phase = 1;
  const p1 = fetchSmartRecruiters({ ...baseCompany }, "global");
  await vi.advanceTimersByTimeAsync(ADVANCE_MS);
  const first = await p1;
  expect(first.ok).toBe(true);
  expect(first.jobs[0].description).toBe("Prior good description");
  expect(first.warnings?.[0]).toContain(
    "listed=1 hydrated=0 staleFallback=1 failed=1 deferred=0 blankInvalid=0 cacheReused=0",
  );
  expect(first.warnings?.[0]).toContain("http=1 network=0 json=0 schema=0 blank=0");
  expect(getKnownSmartRecruitersJob(knownKey("1"))).toEqual({
    description: "Prior good description",
    hydratedAt: staleAt,
  });

  phase = 2;
  const p2 = fetchSmartRecruiters({ ...baseCompany }, "global");
  await vi.advanceTimersByTimeAsync(ADVANCE_MS);
  const second = await p2;
  expect(second.ok).toBe(true);
  expect(second.jobs[0].description).toBe("Prior good description");
  expect(second.warnings?.[0]).toContain(
    "listed=1 hydrated=0 staleFallback=1 failed=1 deferred=0 blankInvalid=1 cacheReused=0",
  );
  expect(second.warnings?.[0]).toContain("http=0 network=0 json=0 schema=0 blank=1");
  expect(getKnownSmartRecruitersJob(knownKey("1"))).toEqual({
    description: "Prior good description",
    hydratedAt: staleAt,
  });

  phase = 3;
  const p3 = fetchSmartRecruiters({ ...baseCompany }, "global");
  await vi.advanceTimersByTimeAsync(ADVANCE_MS);
  const third = await p3;
  expect(third.ok).toBe(true);
  expect(third.jobs[0].description).toContain("Job Description\n");
  expect(third.warnings).toBeUndefined();
  const refreshed = getKnownSmartRecruitersJob(knownKey("1"));
  expect(refreshed?.description).toContain("Job Description\n");
  expect(Date.parse(refreshed?.hydratedAt ?? "")).toBeGreaterThan(Date.parse(staleAt));
});

it("treats future hydration timestamps as due instead of fresh", async () => {
  await seedKnown(mockDb, [
    {
      id: knownKey("1"),
      description: "Stored known description",
      description_hydrated_at: isoOffset(24 * 60 * 60 * 1000),
    },
  ]);
  const detailCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      detailCalls.push(url);
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    }),
  );

  const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
  const pending = fetchSmartRecruiters({ ...baseCompany }, "global");
  await vi.advanceTimersByTimeAsync(ADVANCE_MS);
  const result = await pending;

  expect(result.ok).toBe(true);
  expect(detailCalls).toHaveLength(1);
  expect(result.jobs[0].description).toContain("Job Description\n");
});

it("rejects detail refs outside the SmartRecruiters API origin without fetching", async () => {
  const fetchedUrls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string) => {
      fetchedUrls.push(url);
      return Promise.resolve(
        listResponse([
          listing("1", { ref: "https://evil.example/v1/companies/LendiGroup1/postings/1" }),
        ]),
      );
    }),
  );

  const { fetchSmartRecruiters } = await import("../sources/ats/smart-recruiters");
  const pending = fetchSmartRecruiters({ ...baseCompany }, "global");
  await vi.advanceTimersByTimeAsync(ADVANCE_MS);
  const result = await pending;

  expect(result.ok).toBe(false);
  expect(fetchedUrls).toHaveLength(1);
  expect(result.warnings?.[0]).toContain("schema=1");
});
