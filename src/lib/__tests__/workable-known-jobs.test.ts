import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ATSConfig } from "@/types";
import { canonicalPostingId } from "../canonical-posting-id";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

const KNOWN_URL = "https://apply.workable.com/acme/j/known-1/";
const NEW_URL = "https://apply.workable.com/acme/j/new-1/";
const KNOWN_LOCAL_ID = "global_workable_acme_known-1";
const NEW_LOCAL_ID = "global_workable_acme_new-1";

function mockKnownJobsSelect(
  data: { id: string; description: string }[] | null,
  error: unknown = null,
) {
  mockDb.from.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ data, error }),
    }),
  });
}

describe("loadKnownWorkableJobsFromDB / getKnownWorkableDescription", () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("queries raw_jobs scoped to ats_type = 'workable'", async () => {
    mockKnownJobsSelect([]);
    const { loadKnownWorkableJobsFromDB } = await import("../sources/ats/known-jobs");
    await loadKnownWorkableJobsFromDB();

    expect(mockDb.from).toHaveBeenCalledWith("raw_jobs");
    const selectFn = mockDb.from.mock.results[0].value.select;
    expect(selectFn).toHaveBeenCalledWith("id, description");
    const eqFn = selectFn.mock.results[0].value.eq;
    expect(eqFn).toHaveBeenCalledWith("ats_type", "workable");
  });

  it("returns undefined for a canonical id it never loaded", async () => {
    mockKnownJobsSelect([]);
    const { loadKnownWorkableJobsFromDB, getKnownWorkableDescription } =
      await import("../sources/ats/known-jobs");
    await loadKnownWorkableJobsFromDB();
    const canonicalId = canonicalPostingId("workable", KNOWN_LOCAL_ID, KNOWN_URL);
    expect(getKnownWorkableDescription(canonicalId)).toBeUndefined();
  });

  it("returns the stored description for a production-shaped canonical id", async () => {
    const canonicalId = canonicalPostingId("workable", KNOWN_LOCAL_ID, KNOWN_URL);
    expect(canonicalId).toMatch(/^workable_[a-f0-9]{40}$/);
    mockKnownJobsSelect([{ id: canonicalId, description: "stored desc" }]);
    const { loadKnownWorkableJobsFromDB, getKnownWorkableDescription } =
      await import("../sources/ats/known-jobs");
    await loadKnownWorkableJobsFromDB();
    expect(getKnownWorkableDescription(canonicalId)).toBe("stored desc");
  });

  it("maps legacy pipeline-prefixed local ids to the same canonical id as current ids", () => {
    expect(canonicalPostingId("workable", "local_workable_acme_eng-1", KNOWN_URL)).toBe(
      canonicalPostingId("workable", "global_workable_acme_eng-1", KNOWN_URL),
    );
    expect(canonicalPostingId("workable", "local_workable_acme_eng-1", KNOWN_URL)).toBe(
      canonicalPostingId("workable", "workable_acme_eng-1", KNOWN_URL),
    );
  });

  it("logs and leaves the cache empty when the select fails", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockKnownJobsSelect(null, { message: "connection reset" });
    const { loadKnownWorkableJobsFromDB, getKnownWorkableDescription } =
      await import("../sources/ats/known-jobs");
    await loadKnownWorkableJobsFromDB();

    expect(getKnownWorkableDescription("anything")).toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[known-jobs] loadKnownWorkableJobsFromDB select failed:",
      "connection reset",
    );
    consoleErrorSpy.mockRestore();
  });
});

describe("fetchWorkable — skips detail fetch for known jobs", () => {
  const baseCompany: ATSConfig = {
    name: "Acme",
    slug: "acme",
    country: "US",
    countryFlag: "🇺🇸",
    ats: "workable",
  };

  function mockListResponse(jobs: unknown[]) {
    return {
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify({ jobs }),
    };
  }

  function listJobsFixture() {
    return [
      {
        shortcode: "known-1",
        title: "Known Role",
        url: KNOWN_URL,
        description: "list fallback for known-1",
      },
      {
        shortcode: "new-1",
        title: "New Role",
        url: NEW_URL,
        description: "list fallback for new-1",
      },
    ];
  }

  const ADVANCE_MS = 40_000;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("reuses the stored description for a known canonical job (no detail fetch); still fetches an unseen job's detail page fresh", async () => {
    const canonicalKnownId = canonicalPostingId("workable", KNOWN_LOCAL_ID, KNOWN_URL);
    const legacyCanonicalId = canonicalPostingId(
      "workable",
      "local_workable_acme_known-1",
      KNOWN_URL,
    );
    expect(legacyCanonicalId).toBe(canonicalKnownId);

    mockKnownJobsSelect([{ id: legacyCanonicalId, description: "stored desc for known-1" }]);

    const listFetchedUrls: string[] = [];
    const detailFetchedShortcodes: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        const isDetail = url.includes("/jobs/");
        if (!isDetail) {
          listFetchedUrls.push(url);
          return Promise.resolve(mockListResponse(listJobsFixture()));
        }
        const shortcode = url.match(/\/jobs\/([^/?]+)/)?.[1] ?? "";
        detailFetchedShortcodes.push(shortcode);
        return Promise.resolve({
          status: 200,
          ok: true,
          headers: new Headers(),
          json: async () => ({ full_description: "fresh detail desc" }),
        });
      }),
    );

    const { loadKnownWorkableJobsFromDB } = await import("../sources/ats/known-jobs");
    await loadKnownWorkableJobsFromDB();
    const { fetchWorkable } = await import("../sources/ats/workable");

    const pending = fetchWorkable({ ...baseCompany }, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const result = await pending;

    expect(result.ok).toBe(true);
    expect(result.warnings).toBeUndefined();
    expect(listFetchedUrls).toHaveLength(1);
    expect(detailFetchedShortcodes).toEqual(["new-1"]);

    const knownJob = result.jobs.find((j) => j.id === KNOWN_LOCAL_ID);
    const newJob = result.jobs.find((j) => j.id === NEW_LOCAL_ID);
    expect(knownJob?.description).toBe("stored desc for known-1");
    expect(newJob?.description).toBe("fresh detail desc");
  });

  it("persists the same canonical id through ats-bridge that the cache lookup uses", async () => {
    const canonicalKnownId = canonicalPostingId("workable", KNOWN_LOCAL_ID, KNOWN_URL);
    const canonicalNewId = canonicalPostingId("workable", NEW_LOCAL_ID, NEW_URL);

    mockKnownJobsSelect([{ id: canonicalKnownId, description: "stored desc for known-1" }]);

    let listFetchCount = 0;
    const detailFetchedShortcodes: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        const isDetail = url.includes("/jobs/");
        if (!isDetail) {
          listFetchCount += 1;
          return Promise.resolve(mockListResponse(listJobsFixture()));
        }
        const shortcode = url.match(/\/jobs\/([^/?]+)/)?.[1] ?? "";
        detailFetchedShortcodes.push(shortcode);
        return Promise.resolve({
          status: 200,
          ok: true,
          headers: new Headers(),
          json: async () => ({ full_description: "fresh detail desc" }),
        });
      }),
    );

    const { loadKnownWorkableJobsFromDB } = await import("../sources/ats/known-jobs");
    await loadKnownWorkableJobsFromDB();
    const { fetchCompany } = await import("../ats-bridge");

    const pending = fetchCompany(
      {
        id: "row-1",
        name: "Acme",
        ats: "workable",
        slug: "acme",
        country: "US",
        country_flag: "🇺🇸",
        city: null,
        pipeline_local: false,
        pipeline_global: true,
        is_active: true,
        is_featured: false,
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-01T00:00:00Z",
      },
      "global",
    );
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const result = await pending;

    expect(result.error).toBeNull();
    expect(listFetchCount).toBe(1);
    expect(detailFetchedShortcodes).toEqual(["new-1"]);
    expect(result.jobs.map((j) => j.id).sort()).toEqual([canonicalKnownId, canonicalNewId].sort());

    const knownJob = result.jobs.find((j) => j.id === canonicalKnownId);
    const newJob = result.jobs.find((j) => j.id === canonicalNewId);
    expect(knownJob?.description).toBe("stored desc for known-1");
    expect(newJob?.description).toBe("fresh detail desc");
  });
});
