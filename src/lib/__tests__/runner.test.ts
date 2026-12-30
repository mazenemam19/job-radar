import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

vi.mock("../ats-bridge", () => ({
  fetchCompany: vi.fn(),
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
import { sendScanNotifications } from "../cron/send-scan-notifications";
import { pruneStaleUntrackedRawJobs } from "../cron/prune-raw-jobs";
import type { ATSCompanyRow, RawJob } from "../types";

interface ChainMock extends PromiseLike<{ data: unknown; error: unknown }> {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  neq: ReturnType<typeof vi.fn>;
  in: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  range: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  single: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
  _resolve: () => Promise<{ data: unknown; error: unknown }>;
}

const mockDb = {
  from: vi.fn(),
  rpc: vi.fn(),
};

mockDb.rpc.mockImplementation(async (name: string, args: { p_rows?: { id: string }[] }) => {
  if (name !== "jr_upsert_raw_jobs") return { data: null, error: null };
  return {
    data: (args.p_rows ?? []).map((row) => ({ job_id: row.id, outcome: "inserted" })),
    error: null,
  };
});

function makeChain(data: unknown, error: unknown = null): ChainMock {
  const resolve = () => Promise.resolve({ data, error });

  const self: Partial<ChainMock> = {
    _resolve: resolve,
  };

  self.select = vi.fn().mockReturnValue(self);
  self.eq = vi.fn().mockReturnValue(self);
  self.neq = vi.fn().mockReturnValue(self);
  self.in = vi.fn().mockReturnValue(self);
  self.order = vi.fn().mockReturnValue(self);
  self.range = vi.fn().mockReturnValue(self);
  self.limit = vi.fn().mockReturnValue(self);
  self.single = vi.fn().mockImplementation(resolve);
  self.insert = vi.fn().mockImplementation(resolve);
  self.update = vi.fn().mockReturnValue({ ...self, then: resolve });
  self.upsert = vi.fn().mockImplementation(resolve);

  self.then = <TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?:
      | ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>)
      | null
      | undefined,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null | undefined,
  ): Promise<TResult1 | TResult2> => {
    return resolve().then(onfulfilled ?? undefined, onrejected ?? undefined);
  };

  return self as ChainMock;
}

function makeCompanyRow(overrides: Partial<ATSCompanyRow> = {}): ATSCompanyRow {
  return {
    id: "comp-1",
    name: "Test Corp",
    ats: "greenhouse",
    slug: "testcorp",
    country: "GB",
    country_flag: "🇬🇧",
    city: "London",
    pipeline_local: false,
    pipeline_global: false,
    is_active: true,
    is_featured: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeRawJob(id: string, overrides: Partial<RawJob> = {}): RawJob {
  return {
    id,
    title: "Senior Engineer",
    company: "Test Corp",
    location: "London",
    country: "GB",
    country_flag: "🇬🇧",
    url: `https://example.com/${id}`,
    description: "React TypeScript",
    posted_at: new Date().toISOString(),
    fetched_at: new Date().toISOString(),
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Test Corp",
    ats_type: "greenhouse",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("runCronJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(pruneStaleUntrackedRawJobs).mockResolvedValue({
      ok: true,
      deletedCount: 0,
      cutoff: "2026-08-09T12:00:00.000Z",
    });
  });

  it("returns error when no active companies", async () => {
    mockDb.from.mockReturnValue(makeChain([]));

    const { runCronJob } = await import("../runner");
    const result = await runCronJob("manual");

    expect(result.total_fetched).toBe(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toMatch(/No active companies/i);
  });

  it("calls fetchCompany for each enabled pipeline", async () => {
    const company = makeCompanyRow({
      pipeline_local: true,
      pipeline_global: false,
    });

    const jobs = [makeRawJob("j1"), makeRawJob("j2")];

    mockDb.from.mockImplementation((table: string) => {
      if (table === "ats_companies") return makeChain([company]);
      if (table === "raw_jobs") return makeChain(null);
      if (table === "app_config") return makeChain(null);
      if (table === "cron_logs_v2") return makeChain(null);
      return makeChain(null);
    });

    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Test Corp",
      mode: "global",
      jobs,
      error: null,
    });

    const { runCronJob } = await import("../runner");
    await runCronJob("manual");

    expect(fetchCompany).toHaveBeenCalledTimes(1);
    expect(fetchCompany).toHaveBeenCalledWith(company, "local", expect.any(AbortSignal));
    expect(pruneStaleUntrackedRawJobs).toHaveBeenCalledWith(mockDb);
  });

  it("records fetch errors in source_health without crashing", async () => {
    const company = makeCompanyRow({ pipeline_global: true });

    mockDb.from.mockImplementation((table: string) => {
      if (table === "ats_companies") return makeChain([company]);
      return makeChain(null);
    });

    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Test Corp",
      mode: "global",
      jobs: [],
      error: "ATS timeout",
    });

    const { runCronJob } = await import("../runner");
    const result = await runCronJob("manual");

    expect(result.errors).toContain("Test Corp (global): ATS timeout");
    expect(result.total_fetched).toBe(0);
  });

  it("records a retention failure without failing the completed scrape", async () => {
    const company = makeCompanyRow({ pipeline_global: true });
    mockDb.from.mockImplementation((table: string) => {
      if (table === "ats_companies") return makeChain([company]);
      return makeChain(null);
    });
    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Test Corp",
      mode: "global",
      jobs: [],
      error: null,
    });
    vi.mocked(pruneStaleUntrackedRawJobs).mockResolvedValue({
      ok: false,
      error: "function is missing",
      cutoff: "2026-08-09T12:00:00.000Z",
    });

    const { runCronJob } = await import("../runner");
    const result = await runCronJob("manual");

    expect(result.errors).toContain("Failed to prune stale raw jobs: function is missing");
  });
});

describe("runCronJob — email phase", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls sendScanNotifications with a future deadline", async () => {
    const company = makeCompanyRow();
    const jobs = [makeRawJob("j1")];

    mockDb.from.mockImplementation((table: string) => {
      if (table === "ats_companies") return makeChain([company]);
      return makeChain(null);
    });

    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Test Corp",
      mode: "global",
      jobs,
      error: null,
    });

    const { runCronJob } = await import("../runner");
    await runCronJob("manual");

    expect(sendScanNotifications).toHaveBeenCalledTimes(1);
    const [dbArg, deadlineArg] = vi.mocked(sendScanNotifications).mock.calls[0];
    expect(dbArg).toBe(mockDb);
    expect(deadlineArg).toBeGreaterThan(Date.now());
  });

  it("propagates email-phase errors into the run result", async () => {
    const company = makeCompanyRow();

    mockDb.from.mockImplementation((table: string) => {
      if (table === "ats_companies") return makeChain([company]);
      return makeChain(null);
    });

    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Test Corp",
      mode: "global",
      jobs: [],
      error: null,
    });
    vi.mocked(sendScanNotifications).mockResolvedValue({
      emailResults: [{ email: "user@example.com", sent: false, error: "smtp down" }],
      errors: ["Email failed for user@example.com: smtp down"],
    });

    const { runCronJob } = await import("../runner");
    const result = await runCronJob("manual");

    expect(result.errors).toContain("Email failed for user@example.com: smtp down");
    expect(result.email_results).toEqual([
      { email: "user@example.com", sent: false, error: "smtp down" },
    ]);
  });

  it("does not run the email phase when no companies were scraped", async () => {
    mockDb.from.mockReturnValue(makeChain([]));

    const { runCronJob } = await import("../runner");
    await runCronJob("manual");

    expect(sendScanNotifications).not.toHaveBeenCalled();
  });
});

describe("isCacheFresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns false when user has no cache row", async () => {
    mockDb.from.mockImplementation((table: string) => {
      if (table === "app_config") return makeChain({ last_cron_at: "2025-06-01T09:00:00Z" });
      if (table === "user_jobs_cache") return makeChain(null);
      return makeChain(null);
    });

    const { isCacheFresh } = await import("../runner");
    const fresh = await isCacheFresh("u1");
    expect(fresh).toBe(false);
  });

  it("returns false when cache is older than last cron run", async () => {
    mockDb.from.mockImplementation((table: string) => {
      if (table === "app_config") return makeChain({ last_cron_at: "2025-06-01T09:00:00Z" });
      if (table === "user_jobs_cache") return makeChain({ cached_at: "2025-05-31T09:00:00Z" });
      return makeChain(null);
    });

    const { isCacheFresh } = await import("../runner");
    const fresh = await isCacheFresh("u1");
    expect(fresh).toBe(false);
  });

  it("returns true when cache is newer than last cron run", async () => {
    mockDb.from.mockImplementation((table: string) => {
      if (table === "app_config") return makeChain({ last_cron_at: "2025-06-01T09:00:00Z" });
      if (table === "user_jobs_cache") return makeChain({ cached_at: "2025-06-01T10:00:00Z" });
      return makeChain(null);
    });

    const { isCacheFresh } = await import("../runner");
    const fresh = await isCacheFresh("u1");
    expect(fresh).toBe(true);
  });

  it("returns true when no cron has run yet (no app_config)", async () => {
    mockDb.from.mockImplementation((table: string) => {
      if (table === "app_config") return makeChain(null);
      if (table === "user_jobs_cache") return makeChain({ cached_at: "2025-06-01T09:00:00Z" });
      return makeChain(null);
    });

    const { isCacheFresh } = await import("../runner");
    const fresh = await isCacheFresh("u1");
    expect(fresh).toBe(true);
  });
});
