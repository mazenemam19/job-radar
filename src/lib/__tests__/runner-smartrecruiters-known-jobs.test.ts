import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDb = { from: vi.fn() };

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

const knownMocks = vi.hoisted(() => ({
  loadKnownWorkableJobsFromDB: vi.fn(),
  loadKnownSmartRecruitersJobsFromDB: vi.fn(),
  flushSmartRecruitersHydrationsToDB: vi.fn(),
  resetSmartRecruitersDetailBudget: vi.fn(),
}));

vi.mock("../sources/ats/known-jobs", () => ({
  loadKnownWorkableJobsFromDB: knownMocks.loadKnownWorkableJobsFromDB,
  loadKnownSmartRecruitersJobsFromDB: knownMocks.loadKnownSmartRecruitersJobsFromDB,
  flushSmartRecruitersHydrationsToDB: knownMocks.flushSmartRecruitersHydrationsToDB,
}));

vi.mock("../sources/ats/smart-recruiters", () => ({
  resetSmartRecruitersDetailBudget: knownMocks.resetSmartRecruitersDetailBudget,
}));

vi.mock("../ats-bridge", () => ({
  fetchCompany: vi.fn(),
}));

const upsertMocks = vi.hoisted(() => ({
  upsertRawJobsWithOutcomes: vi.fn(),
}));

vi.mock("../cron/upsert-raw-jobs", () => ({
  upsertRawJobsWithOutcomes: upsertMocks.upsertRawJobsWithOutcomes,
}));

vi.mock("../cron/prune-raw-jobs", () => ({
  pruneStaleUntrackedRawJobs: vi.fn().mockResolvedValue({
    ok: true,
    deletedCount: 0,
    cutoff: "2026-08-09T12:00:00.000Z",
  }),
}));

vi.mock("../cron/send-scan-notifications", () => ({
  sendScanNotifications: vi.fn().mockResolvedValue({ emailResults: [], errors: [] }),
}));

import { fetchCompany } from "../ats-bridge";
import type { ATSCompanyRow } from "../types";

function makeChain(data: unknown, error: unknown = null) {
  const resolve = () => Promise.resolve({ data, error });
  const self: Record<string, unknown> = {
    then: (
      onfulfilled?: (value: { data: unknown; error: unknown }) => unknown,
      onrejected?: (reason: unknown) => unknown,
    ) => resolve().then(onfulfilled, onrejected),
  };
  for (const method of ["select", "eq", "neq", "in", "order", "range", "limit"]) {
    self[method] = vi.fn().mockReturnValue(self);
  }
  self.single = vi.fn().mockImplementation(resolve);
  self.insert = vi.fn().mockImplementation(resolve);
  self.update = vi.fn().mockReturnValue(self);
  self.upsert = vi.fn().mockImplementation(resolve);
  return self;
}

function makeCompanyRow(overrides: Partial<ATSCompanyRow> = {}): ATSCompanyRow {
  return {
    id: "comp-sr",
    name: "Lendi Group",
    ats: "smartrecruiters",
    slug: "LendiGroup1",
    country: "Australia",
    country_flag: "🇦🇺",
    city: null,
    pipeline_local: false,
    pipeline_global: true,
    is_active: true,
    is_featured: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("runCronJob SmartRecruiters known-jobs integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    knownMocks.loadKnownWorkableJobsFromDB.mockResolvedValue(undefined);
    knownMocks.loadKnownSmartRecruitersJobsFromDB.mockResolvedValue(undefined);
    knownMocks.flushSmartRecruitersHydrationsToDB.mockResolvedValue([]);
    knownMocks.resetSmartRecruitersDetailBudget.mockReturnValue(undefined);
    upsertMocks.upsertRawJobsWithOutcomes.mockResolvedValue({
      errors: [],
      outcomes: [
        { id: "persisted-id", outcome: "changed" },
        { id: "missing-outcome-id", outcome: "unchanged" },
      ],
      nonPersistedIds: ["failed-id"],
      lineageEnabled: true,
    });
    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Lendi Group",
      mode: "global",
      jobs: [],
      error: null,
    });
  });

  it("loads SmartRecruiters known state before fetching and flushes hydrated timestamps after upsert", async () => {
    const company = makeCompanyRow();
    mockDb.from.mockImplementation((table: string) => {
      if (table === "ats_companies") return makeChain([company]);
      return makeChain(null);
    });

    const { runCronJob } = await import("../runner");
    await runCronJob("manual");

    expect(knownMocks.loadKnownSmartRecruitersJobsFromDB).toHaveBeenCalledTimes(1);
    expect(knownMocks.resetSmartRecruitersDetailBudget).toHaveBeenCalledTimes(1);
    expect(knownMocks.flushSmartRecruitersHydrationsToDB).toHaveBeenCalledTimes(1);
    expect(knownMocks.flushSmartRecruitersHydrationsToDB).toHaveBeenCalledWith({
      persistedIds: new Set(["persisted-id", "missing-outcome-id"]),
    });
    expect(vi.mocked(fetchCompany)).toHaveBeenCalledTimes(1);

    const loadOrder = knownMocks.loadKnownSmartRecruitersJobsFromDB.mock.invocationCallOrder[0];
    const resetOrder = knownMocks.resetSmartRecruitersDetailBudget.mock.invocationCallOrder[0];
    const fetchOrder = vi.mocked(fetchCompany).mock.invocationCallOrder[0];
    const flushOrder = knownMocks.flushSmartRecruitersHydrationsToDB.mock.invocationCallOrder[0];
    expect(loadOrder).toBeLessThan(resetOrder);
    expect(resetOrder).toBeLessThan(fetchOrder);
    expect(fetchOrder).toBeLessThan(flushOrder);
  });

  it("does not flush when no active companies were loaded", async () => {
    mockDb.from.mockImplementation(() => makeChain([]));

    const { runCronJob } = await import("../runner");
    await runCronJob("manual");

    expect(knownMocks.loadKnownSmartRecruitersJobsFromDB).toHaveBeenCalledTimes(1);
    expect(knownMocks.flushSmartRecruitersHydrationsToDB).not.toHaveBeenCalled();
  });
});
