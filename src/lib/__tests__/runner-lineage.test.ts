import { describe, expect, it, vi, beforeEach } from "vitest";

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
import type { ATSCompanyRow, RawJob } from "../types";

interface ChainMock extends PromiseLike<{ data: unknown; error: unknown }> {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  neq: ReturnType<typeof vi.fn>;
  in: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  single: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
}

function makeChain(data: unknown, error: unknown = null): ChainMock {
  const resolve = () => Promise.resolve({ data, error });
  const self: Partial<ChainMock> = {};
  self.select = vi.fn().mockReturnValue(self);
  self.eq = vi.fn().mockReturnValue(self);
  self.neq = vi.fn().mockReturnValue(self);
  self.in = vi.fn().mockReturnValue(self);
  self.order = vi.fn().mockReturnValue(self);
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
  ): Promise<TResult1 | TResult2> =>
    resolve().then(onfulfilled ?? undefined, onrejected ?? undefined);
  return self as ChainMock;
}

const mockDb = {
  from: vi.fn(),
  rpc: vi.fn(),
};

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
    pipeline_global: true,
    is_active: true,
    is_featured: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeRawJob(id: string): RawJob {
  return {
    id,
    title: "Senior Engineer",
    company: "Test Corp",
    location: "London",
    country: "GB",
    country_flag: "🇬🇧",
    url: `https://example.com/${id}`,
    description: "React TypeScript",
    posted_at: "2026-01-01T00:00:00.000Z",
    fetched_at: "2026-01-02T00:00:00.000Z",
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Test Corp",
    ats_type: "greenhouse",
    created_at: "2026-01-02T00:00:00.000Z",
  };
}

describe("runner lineage instrumentation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.RAW_JOB_LINEAGE_ENABLED;
    mockDb.rpc.mockImplementation(async (name: string, args: { p_rows?: { id: string }[] }) => {
      if (name !== "jr_upsert_raw_jobs") return { data: null, error: null };
      return {
        data: (args.p_rows ?? []).map((row) => ({ job_id: row.id, outcome: "inserted" })),
        error: null,
      };
    });
    mockDb.from.mockImplementation((table: string) => {
      if (table === "ats_companies") return makeChain([makeCompanyRow()]);
      return makeChain(null);
    });
  });

  it("threads the observing run id into the lineage upsert", async () => {
    vi.mocked(fetchCompany).mockResolvedValue({
      company: "Test Corp",
      mode: "global",
      jobs: [makeRawJob("run-job")],
      error: null,
    });
    const { runCronJob } = await import("../runner");

    await runCronJob("manual", { runId: "run-fixed" });

    const lineageCall = mockDb.rpc.mock.calls.find((call) => call[0] === "jr_upsert_raw_jobs");
    expect(lineageCall?.[1]).toMatchObject({ p_run_id: "run-fixed" });
  });

  it("keeps fetched company selection identical with lineage enabled and disabled", async () => {
    const dispatched: string[] = [];
    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => {
      dispatched.push(`${row.id}:${mode}`);
      return { company: row.name, mode, jobs: [makeRawJob(`job-${mode}`)], error: null };
    });
    const { runCronJob } = await import("../runner");

    await runCronJob("manual", { runId: "run-enabled" });
    const enabledDispatch = [...dispatched];

    dispatched.length = 0;
    process.env.RAW_JOB_LINEAGE_ENABLED = "false";
    try {
      await runCronJob("manual", { runId: "run-disabled" });
    } finally {
      delete process.env.RAW_JOB_LINEAGE_ENABLED;
    }

    expect(dispatched).toEqual(enabledDispatch);
  });
});
