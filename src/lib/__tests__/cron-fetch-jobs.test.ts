import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../ats-bridge", () => ({
  fetchCompany: vi.fn(),
}));

import { fetchCompany } from "../ats-bridge";
import {
  DEFAULT_TASK_BATCH_SIZE,
  taskBatchSize,
  withConcurrencyLimit,
  fetchAllCompanyJobs,
} from "../cron/fetch-jobs";
import { WORKABLE_LANE_COUNT } from "../sources/ats/workable";
import type { ATSCompanyRow, RawJob } from "../types";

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
  };
}

describe("withConcurrencyLimit", () => {
  it("runs every task and preserves each result", async () => {
    const tasks = [1, 2, 3, 4, 5].map((n) => () => Promise.resolve(n * 10));
    const results = await withConcurrencyLimit(tasks, 2);
    expect(results.sort()).toEqual([10, 20, 30, 40, 50]);
  });

  it("settles every task even when the limit is smaller than the task count", async () => {
    let settled = 0;
    const tasks = Array.from({ length: 10 }, () => async () => {
      await new Promise((r) => setTimeout(r, 1));
      settled++;
      return true;
    });

    const results = await withConcurrencyLimit(tasks, 3);
    expect(settled).toBe(10);
    expect(results).toHaveLength(10);
  });

  it("never runs more than `limit` tasks concurrently", async () => {
    let current = 0;
    let peak = 0;
    const tasks = Array.from({ length: 266 }, () => async () => {
      current++;
      peak = Math.max(peak, current);
      await new Promise((r) => setTimeout(r, 5));
      current--;
      return true;
    });

    const results = await withConcurrencyLimit(tasks, 8);
    expect(peak).toBe(8);
    expect(results).toHaveLength(266);
  });

  it("preserves result order regardless of completion order", async () => {
    const delays = [30, 5, 20, 1, 15];
    const tasks = delays.map((ms, i) => async () => {
      await new Promise((r) => setTimeout(r, ms));
      return i;
    });

    const results = await withConcurrencyLimit(tasks, 2);
    expect(results).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("taskBatchSize", () => {
  it("uses the conservative default for an absent or invalid override", () => {
    expect(taskBatchSize(undefined)).toBe(DEFAULT_TASK_BATCH_SIZE);
    expect(taskBatchSize("0")).toBe(DEFAULT_TASK_BATCH_SIZE);
    expect(taskBatchSize("101")).toBe(DEFAULT_TASK_BATCH_SIZE);
    expect(taskBatchSize("not-a-number")).toBe(DEFAULT_TASK_BATCH_SIZE);
  });

  it("accepts a whole-number override within the safe range", () => {
    expect(taskBatchSize("24")).toBe(24);
  });
});

describe("fetchAllCompanyJobs", () => {
  const FAR_FUTURE_DEADLINE = Date.now() + 60_000;
  const FAR_FUTURE_CUTOFF = Date.now() + 120_000;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("builds one task per enabled pipeline and aggregates jobs", async () => {
    const companies = [
      makeCompanyRow({ id: "a", name: "Company A", pipeline_local: true, pipeline_global: true }),
      makeCompanyRow({ id: "b", name: "Company B", pipeline_local: true, pipeline_global: false }),
    ];

    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => ({
      company: row.name,
      mode,
      jobs: [makeRawJob(`${row.id}-${mode}`)],
      error: null,
    }));

    const result = await fetchAllCompanyJobs(companies, FAR_FUTURE_DEADLINE, FAR_FUTURE_CUTOFF);

    expect(fetchCompany).toHaveBeenCalledTimes(3);
    expect(result.allJobs).toHaveLength(3);
    expect(result.errors).toHaveLength(0);
    expect(Object.keys(result.sourceHealth)).toHaveLength(3);
  });

  it("records per-source errors without dropping successful sources", async () => {
    const companies = [
      makeCompanyRow({ id: "a", pipeline_local: true }),
      makeCompanyRow({ id: "b", pipeline_local: true }),
    ];

    vi.mocked(fetchCompany).mockImplementation(async (row) => {
      if (row.id === "a") return { company: row.name, mode: "local", jobs: [], error: "timeout" };
      return { company: row.name, mode: "local", jobs: [makeRawJob("b-local")], error: null };
    });

    const result = await fetchAllCompanyJobs(companies, FAR_FUTURE_DEADLINE, FAR_FUTURE_CUTOFF);

    expect(result.errors).toEqual(["Test Corp (local): timeout"]);
    expect(result.allJobs).toHaveLength(1);
    expect(result.sourceHealth["Test Corp:local"]).toBeDefined();
  });

  it("returns empty results when no company has an enabled pipeline", async () => {
    const companies = [makeCompanyRow({ pipeline_local: false, pipeline_global: false })];
    const result = await fetchAllCompanyJobs(companies, FAR_FUTURE_DEADLINE, FAR_FUTURE_CUTOFF);

    expect(fetchCompany).not.toHaveBeenCalled();
    expect(result.allJobs).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
  });

  it("scans only the selected company batch", async () => {
    const companies = Array.from({ length: 5 }, (_, index) =>
      makeCompanyRow({
        id: `c${index}`,
        name: `Company ${index}`,
        created_at: `2025-01-0${index + 1}T00:00:00Z`,
        pipeline_global: true,
      }),
    );
    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => ({
      company: row.name,
      mode,
      jobs: [],
      error: null,
    }));

    await fetchAllCompanyJobs(companies, FAR_FUTURE_DEADLINE, FAR_FUTURE_CUTOFF, 2);

    expect(fetchCompany).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchCompany).mock.calls.map(([row]) => row.id)).toEqual(["c0", "c1"]);
  });

  it("aggregates warnings separately from errors for an otherwise-successful fetch", async () => {
    const companies = [makeCompanyRow({ id: "a", name: "Devsquad", pipeline_global: true })];

    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => ({
      company: row.name,
      mode,
      jobs: [makeRawJob("a-global")],
      error: null,
      warnings: [
        "2/15 job detail fetches failed (dead/removed links) — used list description as fallback",
      ],
    }));

    const result = await fetchAllCompanyJobs(companies, FAR_FUTURE_DEADLINE, FAR_FUTURE_CUTOFF);

    expect(result.errors).toHaveLength(0);
    expect(result.allJobs).toHaveLength(1);
    expect(result.warnings).toEqual([
      "Devsquad (global): 2/15 job detail fetches failed (dead/removed links) — used list description as fallback",
    ]);
  });
});

describe("fetchAllCompanyJobs — time budget", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stops dispatching new fetches once the deadline has passed, recording the rest as skipped", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);

    const deadline = start + 5000;
    const hardCutoff = start + 60_000;
    const companies = Array.from({ length: 5 }, (_, i) =>
      makeCompanyRow({ id: `c${i}`, name: `Company ${i}`, pipeline_local: true }),
    );

    let elapsed = 0;
    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => {
      elapsed += 3000;
      vi.setSystemTime(Date.now() + 3000);
      return { company: row.name, mode, jobs: [makeRawJob(`${row.id}-${mode}`)], error: null };
    });

    try {
      const result = await fetchAllCompanyJobs(companies, deadline, hardCutoff);

      expect(fetchCompany).toHaveBeenCalledTimes(2);
      expect(result.allJobs).toHaveLength(2);
      expect(elapsed).toBe(6000);

      const skipped = result.errors.filter((e) => e.includes("Skipped — time budget exceeded"));
      expect(skipped).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not skip anything when every fetch finishes inside the deadline", async () => {
    const deadline = Date.now() + 60_000;
    const hardCutoff = Date.now() + 120_000;
    const companies = [makeCompanyRow({ pipeline_local: true, pipeline_global: true })];

    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => ({
      company: row.name,
      mode,
      jobs: [],
      error: null,
    }));

    const result = await fetchAllCompanyJobs(companies, deadline, hardCutoff);

    expect(fetchCompany).toHaveBeenCalledTimes(2);
    expect(result.errors).toHaveLength(0);
  });
});

describe("fetchAllCompanyJobs — Workable gets its own concurrency pool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not let a stalled batch of Workable fetches reduce dispatch for other ATS types", async () => {
    let workableCallCount = 0;
    let otherCallCount = 0;
    const releaseWorkable: Array<() => void> = [];

    vi.mocked(fetchCompany).mockImplementation((row, mode) => {
      if (row.ats === "workable") {
        workableCallCount++;
        return new Promise((resolve) => {
          releaseWorkable.push(() => resolve({ company: row.name, mode, jobs: [], error: null }));
        });
      }
      otherCallCount++;
      return Promise.resolve({ company: row.name, mode, jobs: [], error: null });
    });

    const companies = [
      ...Array.from({ length: 6 }, (_, i) =>
        makeCompanyRow({
          id: `w${i}`,
          name: `Workable ${i}`,
          ats: "workable",
          pipeline_global: true,
        }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        makeCompanyRow({
          id: `g${i}`,
          name: `Greenhouse ${i}`,
          ats: "greenhouse",
          pipeline_global: true,
        }),
      ),
    ];

    const deadline = Date.now() + 60_000;
    const hardCutoff = Date.now() + 120_000;
    const pending = fetchAllCompanyJobs(companies, deadline, hardCutoff);

    await new Promise((r) => setTimeout(r, 10));

    expect(workableCallCount).toBe(WORKABLE_LANE_COUNT);
    expect(otherCallCount).toBe(10);

    while (releaseWorkable.length > 0) {
      releaseWorkable.splice(0, releaseWorkable.length).forEach((release) => release());
      await new Promise((r) => setTimeout(r, 0));
    }
    await pending;
  });
});
