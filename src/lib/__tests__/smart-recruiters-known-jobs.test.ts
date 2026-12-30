import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { canonicalPostingId } from "../canonical-posting-id";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

interface KnownRow {
  id: string;
  description: string | null;
  description_hydrated_at: string | null;
}

function makePageChain(handler: (from: number, to: number) => Promise<unknown>) {
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.range.mockImplementation(handler);
  return chain;
}

function mockPages(rows: KnownRow[], error: unknown = null) {
  const ranges: Array<[number, number]> = [];
  const selectCalls: unknown[][] = [];
  const eqCalls: unknown[][] = [];
  mockDb.from.mockImplementation((table: string) => {
    if (table !== "raw_jobs") throw new Error(`unexpected table ${table}`);
    const chain = makePageChain(async (from, to) => {
      ranges.push([from, to]);
      return { data: rows.slice(from, to + 1), error };
    });
    chain.select.mockImplementation((...args: unknown[]) => {
      selectCalls.push(args);
      return chain;
    });
    chain.eq.mockImplementation((...args: unknown[]) => {
      eqCalls.push(args);
      return chain;
    });
    return chain;
  });
  return { ranges, selectCalls, eqCalls };
}

function makeUpdateChain(
  handler: (payload: Record<string, unknown>, ids: string[]) => Promise<{ error: unknown }>,
) {
  const chain = {
    update: vi.fn(),
    in: vi.fn(),
  };
  chain.update.mockImplementation((payload: Record<string, unknown>) => {
    chain.in.mockImplementation((_column: string, ids: string[]) => handler(payload, ids));
    return chain;
  });
  return chain;
}

describe("known SmartRecruiters jobs loader", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("loads every page beyond 1,000 rows keyed by canonical raw_jobs.id with description and hydration age", async () => {
    const rows: KnownRow[] = Array.from({ length: 1500 }, (_, index) => ({
      id: `smartrecruiters_row_${index}`,
      description: `desc-${index}`,
      description_hydrated_at:
        index === 1200 ? "2026-12-29T10:00:00.000Z" : "2026-12-01T10:00:00.000Z",
    }));
    const { ranges, selectCalls, eqCalls } = mockPages(rows);
    const { getKnownSmartRecruitersJob, loadKnownSmartRecruitersJobsFromDB } =
      await import("../sources/ats/known-jobs");

    await loadKnownSmartRecruitersJobsFromDB();

    expect(selectCalls).toEqual([
      ["id, description, description_hydrated_at"],
      ["id, description, description_hydrated_at"],
    ]);
    expect(eqCalls).toEqual([
      ["ats_type", "smartrecruiters"],
      ["ats_type", "smartrecruiters"],
    ]);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(getKnownSmartRecruitersJob("smartrecruiters_row_1200")).toEqual({
      description: "desc-1200",
      hydratedAt: "2026-12-29T10:00:00.000Z",
    });
    expect(getKnownSmartRecruitersJob("smartrecruiters_row_1499")).toEqual({
      description: "desc-1499",
      hydratedAt: "2026-12-01T10:00:00.000Z",
    });
  });

  it("stops page loading after an exact 1,000-row page when the next page is empty", async () => {
    const rows: KnownRow[] = Array.from({ length: 1000 }, (_, index) => ({
      id: `row_${index}`,
      description: `desc-${index}`,
      description_hydrated_at: null,
    }));
    const { ranges } = mockPages(rows);
    const { getKnownSmartRecruitersJob, loadKnownSmartRecruitersJobsFromDB } =
      await import("../sources/ats/known-jobs");

    await loadKnownSmartRecruitersJobsFromDB();

    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(getKnownSmartRecruitersJob("row_999")?.hydratedAt).toBeNull();
  });

  it("logs and clears the cache when a page fails after an earlier successful load", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockPages([
      { id: "row_1", description: "stored", description_hydrated_at: "2026-12-29T10:00:00Z" },
    ]);
    const { getKnownSmartRecruitersJob, loadKnownSmartRecruitersJobsFromDB } =
      await import("../sources/ats/known-jobs");
    await loadKnownSmartRecruitersJobsFromDB();
    expect(getKnownSmartRecruitersJob("row_1")?.description).toBe("stored");

    mockPages([], { message: "connection reset" });
    await loadKnownSmartRecruitersJobsFromDB();

    expect(getKnownSmartRecruitersJob("row_1")).toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[known-jobs] loadKnownSmartRecruitersJobsFromDB select failed:",
      "connection reset",
    );
    consoleErrorSpy.mockRestore();
  });

  it("logs and clears the cache when the loader throws", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockDb.from.mockImplementation(() => {
      throw new Error("offline");
    });
    const { getKnownSmartRecruitersJob, loadKnownSmartRecruitersJobsFromDB } =
      await import("../sources/ats/known-jobs");

    await loadKnownSmartRecruitersJobsFromDB();

    expect(getKnownSmartRecruitersJob("anything")).toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[known-jobs] loadKnownSmartRecruitersJobsFromDB threw:",
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it("matches the canonical bridge identity for the same provider slug and posting id", async () => {
    const { smartRecruitersDescriptionKey } = await import("../sources/ats/known-jobs");
    const url = "https://jobs.smartrecruiters.com/LendiGroup1/744000012345";
    expect(smartRecruitersDescriptionKey("LendiGroup1", "744000012345", url)).toBe(
      canonicalPostingId("smartrecruiters", "global_sr_LendiGroup1_744000012345", url),
    );
    expect(smartRecruitersDescriptionKey("LendiGroup1", "744000012345", url)).toBe(
      canonicalPostingId("smartrecruiters", "local_sr_LendiGroup1_744000012345", url),
    );
  });
});

describe("SmartRecruiters hydration flush", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("updates only remembered hydrated ids and clears them after success", async () => {
    const updates: Array<{ payload: Record<string, unknown>; ids: string[] }> = [];
    mockDb.from.mockImplementation((table: string) => {
      expect(table).toBe("raw_jobs");
      return makeUpdateChain(async (payload, ids) => {
        updates.push({ payload, ids });
        return { error: null };
      });
    });
    const { flushSmartRecruitersHydrationsToDB, rememberSmartRecruitersDescription } =
      await import("../sources/ats/known-jobs");

    rememberSmartRecruitersDescription("id_a", "desc a", "2026-12-30T12:00:00.000Z");
    rememberSmartRecruitersDescription("id_b", "desc b", "2026-12-30T12:00:00.000Z");
    rememberSmartRecruitersDescription("id_c", "desc c", "2026-12-30T12:05:00.000Z");
    rememberSmartRecruitersDescription("blank_id", "   ", "2026-12-30T12:06:00.000Z");

    await flushSmartRecruitersHydrationsToDB();

    expect(updates).toEqual([
      {
        payload: { description_hydrated_at: "2026-12-30T12:00:00.000Z" },
        ids: ["id_a", "id_b"],
      },
      {
        payload: { description_hydrated_at: "2026-12-30T12:05:00.000Z" },
        ids: ["id_c"],
      },
    ]);

    await flushSmartRecruitersHydrationsToDB();
    expect(updates).toHaveLength(2);
  });

  it("logs a failed update and retries the pending id on the next flush", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let attempt = 0;
    const updates: string[][] = [];
    mockDb.from.mockImplementation(() =>
      makeUpdateChain(async (_payload, ids) => {
        attempt += 1;
        updates.push(ids);
        return attempt === 1 ? { error: { message: "write failed" } } : { error: null };
      }),
    );
    const { flushSmartRecruitersHydrationsToDB, rememberSmartRecruitersDescription } =
      await import("../sources/ats/known-jobs");

    rememberSmartRecruitersDescription("id_retry", "desc", "2026-12-30T12:00:00.000Z");
    await flushSmartRecruitersHydrationsToDB();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[known-jobs] flushSmartRecruitersHydrationsToDB update failed:",
      "write failed",
    );

    await flushSmartRecruitersHydrationsToDB();
    expect(updates).toEqual([["id_retry"], ["id_retry"]]);

    await flushSmartRecruitersHydrationsToDB();
    expect(updates).toHaveLength(2);
    consoleErrorSpy.mockRestore();
  });

  it("drops pending ids that the raw-job upsert did not confirm persisted", async () => {
    const updates: string[][] = [];
    mockDb.from.mockImplementation(() =>
      makeUpdateChain(async (_payload, ids) => {
        updates.push(ids);
        return { error: null };
      }),
    );
    const { flushSmartRecruitersHydrationsToDB, rememberSmartRecruitersDescription } =
      await import("../sources/ats/known-jobs");

    rememberSmartRecruitersDescription("id_persisted_a", "desc a", "2026-12-30T12:00:00.000Z");
    rememberSmartRecruitersDescription("id_failed", "desc b", "2026-12-30T12:00:00.000Z");
    rememberSmartRecruitersDescription("id_persisted_c", "desc c", "2026-12-30T12:00:00.000Z");

    const errors = await flushSmartRecruitersHydrationsToDB({
      persistedIds: new Set(["id_persisted_a", "id_persisted_c"]),
    });
    expect(errors).toEqual([]);
    expect(updates).toEqual([["id_persisted_a", "id_persisted_c"]]);

    await flushSmartRecruitersHydrationsToDB();
    expect(updates).toHaveLength(1);
  });

  it("chunks long id lists under the query-character budget", async () => {
    const updates: string[][] = [];
    mockDb.from.mockImplementation(() =>
      makeUpdateChain(async (_payload, ids) => {
        updates.push(ids);
        return { error: null };
      }),
    );
    const { flushSmartRecruitersHydrationsToDB, rememberSmartRecruitersDescription } =
      await import("../sources/ats/known-jobs");

    const ids = Array.from(
      { length: 120 },
      (_, index) => `smartrecruiters_${"a".repeat(45)}_${String(index).padStart(3, "0")}`,
    );
    for (const id of ids) {
      rememberSmartRecruitersDescription(id, "desc", "2026-12-30T12:00:00.000Z");
    }

    await flushSmartRecruitersHydrationsToDB();
    expect(updates.length).toBeGreaterThan(1);
    expect(updates.flat()).toEqual(ids);
    for (const chunk of updates) {
      const chars = chunk.reduce((total, id) => total + encodeURIComponent(id).length + 4, 0);
      expect(chars).toBeLessThanOrEqual(5600);
    }
  });

  it("returns thrown flush errors and keeps pending ids for a later retry", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockDb.from.mockImplementation(() => {
      throw new Error("offline");
    });
    const { flushSmartRecruitersHydrationsToDB, rememberSmartRecruitersDescription } =
      await import("../sources/ats/known-jobs");

    rememberSmartRecruitersDescription("id_throw", "desc", "2026-12-30T12:00:00.000Z");
    const errors = await flushSmartRecruitersHydrationsToDB();
    expect(errors).toEqual(["SmartRecruiters hydrated-timestamp update failed: offline"]);

    const updates: string[][] = [];
    mockDb.from.mockImplementation(() =>
      makeUpdateChain(async (_payload, ids) => {
        updates.push(ids);
        return { error: null };
      }),
    );
    expect(await flushSmartRecruitersHydrationsToDB()).toEqual([]);
    expect(updates).toEqual([["id_throw"]]);
    consoleErrorSpy.mockRestore();
  });
});
