import { describe, expect, it, vi } from "vitest";
import { computeRawJobContentHash } from "../cron/raw-job-lineage";
import { upsertRawJobsWithOutcomes } from "../cron/upsert-raw-jobs";
import type { RawJob } from "../types";
import { makeFakeLineageDb, type StoredRawJobRow } from "./helpers/raw-job-lineage-fake";

function makeRawJob(id: string, overrides: Partial<RawJob> = {}): RawJob {
  return {
    id,
    title: "Senior Engineer",
    company: "Test Corp",
    location: "Berlin, Germany",
    country: "Germany",
    country_flag: "🇩🇪",
    url: `https://example.com/${id}`,
    description: "React TypeScript",
    posted_at: "2026-01-01T10:00:00.000Z",
    fetched_at: "2026-01-02T10:00:00.000Z",
    date_unknown: false,
    is_remote: false,
    salary: "€80k",
    mode: "global",
    visa_sponsorship: false,
    source_name: "Test Corp",
    ats_type: "greenhouse",
    created_at: "2026-01-02T10:00:00.000Z",
    country_code: "DE",
    city: "Berlin",
    source_location: "Berlin, Germany",
    workplace_type: "hybrid",
    employment_types: ["full_time"],
    work_authorization_status: "sponsorship_available",
    work_authorization_evidence: "We sponsor visas.",
    language_requirements: ["English"],
    language_evidence: "English is our working language.",
    source_country_code: "DE",
    ...overrides,
  };
}

function storedRow(rows: Map<string, StoredRawJobRow>, id: string): StoredRawJobRow {
  const row = rows.get(id);
  if (!row) throw new Error(`missing stored row ${id}`);
  return row;
}

describe("upsertRawJobsWithOutcomes lineage", () => {
  it("preserves first-seen, created, hash and revision while identical conflicts advance observation", async () => {
    let clock = "2026-01-10T00:00:00.000Z";
    const fake = makeFakeLineageDb({ now: () => clock });
    const job = makeRawJob("job-1");

    const first = await upsertRawJobsWithOutcomes(fake.db as never, [job], { runId: "run-1" });
    expect(first.outcomes).toEqual([{ id: "job-1", outcome: "inserted" }]);

    const initial = storedRow(fake.rows, "job-1");
    expect(initial.created_at).toBe(clock);
    expect(initial.first_seen_at).toBe(clock);
    expect(initial.first_seen_basis).toBe("observed");
    expect(initial.last_seen_at).toBe(clock);
    expect(initial.last_seen_run_id).toBe("run-1");
    expect(initial.revision_count).toBe(0);
    expect(initial.last_changed_at).toBeNull();
    expect(initial.content_hash).toBe(computeRawJobContentHash(job));

    clock = "2026-01-11T00:00:00.000Z";
    const repeat = { ...job, fetched_at: clock };
    const second = await upsertRawJobsWithOutcomes(fake.db as never, [repeat], { runId: "run-2" });
    expect(second.outcomes).toEqual([{ id: "job-1", outcome: "unchanged" }]);

    const repeated = storedRow(fake.rows, "job-1");
    expect(repeated.created_at).toBe("2026-01-10T00:00:00.000Z");
    expect(repeated.first_seen_at).toBe("2026-01-10T00:00:00.000Z");
    expect(repeated.content_hash).toBe(initial.content_hash);
    expect(repeated.revision_count).toBe(0);
    expect(repeated.last_changed_at).toBeNull();
    expect(repeated.last_seen_at).toBe(clock);
    expect(repeated.last_seen_run_id).toBe("run-2");
    expect(repeated.fetched_at).toBe(clock);
  });

  it("increments revision exactly once for a substantive edit and keeps it stable afterward", async () => {
    let clock = "2026-02-01T00:00:00.000Z";
    const fake = makeFakeLineageDb({ now: () => clock });
    const job = makeRawJob("job-edit");
    await upsertRawJobsWithOutcomes(fake.db as never, [job], { runId: "run-1" });

    clock = "2026-02-02T00:00:00.000Z";
    const edited = { ...job, description: "React TypeScript and GraphQL", fetched_at: clock };
    const revision = await upsertRawJobsWithOutcomes(fake.db as never, [edited], {
      runId: "run-2",
    });
    expect(revision.outcomes).toEqual([{ id: "job-edit", outcome: "changed" }]);

    const afterEdit = storedRow(fake.rows, "job-edit");
    expect(afterEdit.revision_count).toBe(1);
    expect(afterEdit.last_changed_at).toBe(clock);
    expect(afterEdit.first_seen_at).toBe("2026-02-01T00:00:00.000Z");
    expect(afterEdit.created_at).toBe("2026-02-01T00:00:00.000Z");
    expect(afterEdit.content_hash).toBe(computeRawJobContentHash(edited));

    clock = "2026-02-03T00:00:00.000Z";
    const repeat = await upsertRawJobsWithOutcomes(
      fake.db as never,
      [{ ...edited, fetched_at: clock }],
      { runId: "run-3" },
    );
    expect(repeat.outcomes).toEqual([{ id: "job-edit", outcome: "unchanged" }]);
    const afterRepeat = storedRow(fake.rows, "job-edit");
    expect(afterRepeat.revision_count).toBe(1);
    expect(afterRepeat.last_changed_at).toBe("2026-02-02T00:00:00.000Z");
    expect(afterRepeat.last_seen_at).toBe(clock);
  });

  it("never increments revision for fetch-only changes, including date-unknown fallback timestamps", async () => {
    let clock = "2026-03-01T00:00:00.000Z";
    const fake = makeFakeLineageDb({ now: () => clock });
    const job = makeRawJob("job-fetch", {
      date_unknown: true,
      posted_at: "2026-03-01T00:00:00.000Z",
      fetched_at: "2026-03-01T00:00:00.000Z",
    });
    await upsertRawJobsWithOutcomes(fake.db as never, [job], { runId: "run-1" });
    const hash = storedRow(fake.rows, "job-fetch").content_hash;

    clock = "2026-03-02T00:00:00.000Z";
    const refetched = makeRawJob("job-fetch", {
      date_unknown: true,
      posted_at: clock,
      fetched_at: clock,
      created_at: clock,
      source_name: "Refreshed label",
      ats_type: "lever",
      mode: "local",
    });
    const report = await upsertRawJobsWithOutcomes(fake.db as never, [refetched], {
      runId: "run-2",
    });

    expect(report.outcomes).toEqual([{ id: "job-fetch", outcome: "unchanged" }]);
    const stored = storedRow(fake.rows, "job-fetch");
    expect(stored.revision_count).toBe(0);
    expect(stored.last_changed_at).toBeNull();
    expect(stored.content_hash).toBe(hash);
    expect(stored.first_seen_at).toBe("2026-03-01T00:00:00.000Z");
    expect(stored.created_at).toBe("2026-03-01T00:00:00.000Z");
    expect(stored.posted_at).toBe(clock);
    expect(stored.fetched_at).toBe(clock);
    expect(stored.last_seen_at).toBe(clock);
    expect(stored.last_seen_run_id).toBe("run-2");
  });
});

describe("upsertRawJobsWithOutcomes legacy baselines and transitions", () => {
  it("initializes a legacy NULL-hash baseline without new-discovery or revision counts", async () => {
    let clock = "2026-04-01T00:00:00.000Z";
    const fake = makeFakeLineageDb({ now: () => clock });
    const job = makeRawJob("job-legacy");
    await upsertRawJobsWithOutcomes(fake.db as never, [job], { runId: "seed" });

    const legacy = storedRow(fake.rows, "job-legacy");
    legacy.created_at = "2025-12-01T00:00:00.000Z";
    legacy.fetched_at = "2025-12-01T00:00:00.000Z";
    legacy.first_seen_at = null;
    legacy.first_seen_basis = "legacy_baseline";
    legacy.last_seen_at = "2025-12-01T00:00:00.000Z";
    legacy.last_seen_run_id = null;
    legacy.content_hash = null;
    legacy.revision_count = 0;
    legacy.last_changed_at = null;

    clock = "2026-04-02T00:00:00.000Z";
    const baseline = await upsertRawJobsWithOutcomes(fake.db as never, [job], { runId: "run-1" });
    expect(baseline.outcomes).toEqual([{ id: "job-legacy", outcome: "unchanged" }]);
    const afterBaseline = storedRow(fake.rows, "job-legacy");
    expect(afterBaseline.content_hash).toBe(computeRawJobContentHash(job));
    expect(afterBaseline.revision_count).toBe(0);
    expect(afterBaseline.last_changed_at).toBeNull();
    expect(afterBaseline.first_seen_at).toBeNull();
    expect(afterBaseline.first_seen_basis).toBe("legacy_baseline");
    expect(afterBaseline.created_at).toBe("2025-12-01T00:00:00.000Z");
    expect(afterBaseline.last_seen_at).toBe(clock);
    expect(afterBaseline.last_seen_run_id).toBe("run-1");

    clock = "2026-04-03T00:00:00.000Z";
    const edited = { ...job, title: "Staff Engineer", fetched_at: clock };
    const revision = await upsertRawJobsWithOutcomes(fake.db as never, [edited], {
      runId: "run-2",
    });
    expect(revision.outcomes).toEqual([{ id: "job-legacy", outcome: "changed" }]);
    const afterEdit = storedRow(fake.rows, "job-legacy");
    expect(afterEdit.revision_count).toBe(1);
    expect(afterEdit.last_changed_at).toBe(clock);
    expect(afterEdit.first_seen_at).toBeNull();
    expect(afterEdit.first_seen_basis).toBe("legacy_baseline");
  });

  it("keeps concurrent duplicate calls atomic with no revision drift or duplicate rows", async () => {
    let clock = "2026-05-01T00:00:00.000Z";
    const fake = makeFakeLineageDb({ now: () => clock });
    const job = makeRawJob("job-race");

    const firstPair = await Promise.all([
      upsertRawJobsWithOutcomes(fake.db as never, [job], { runId: "run-a" }),
      upsertRawJobsWithOutcomes(fake.db as never, [job], { runId: "run-b" }),
    ]);
    const firstOutcomes = firstPair.flatMap((report) => report.outcomes.map((row) => row.outcome));
    expect(firstOutcomes.sort()).toEqual(["inserted", "unchanged"]);
    expect(fake.rows.size).toBe(1);
    expect(storedRow(fake.rows, "job-race").revision_count).toBe(0);

    clock = "2026-05-02T00:00:00.000Z";
    const edited = { ...job, description: "React TypeScript and AWS", fetched_at: clock };
    const secondPair = await Promise.all([
      upsertRawJobsWithOutcomes(fake.db as never, [edited], { runId: "run-c" }),
      upsertRawJobsWithOutcomes(fake.db as never, [edited], { runId: "run-d" }),
    ]);
    const secondOutcomes = secondPair.flatMap((report) =>
      report.outcomes.map((row) => row.outcome),
    );
    expect(secondOutcomes.sort()).toEqual(["changed", "unchanged"]);
    expect(fake.rows.size).toBe(1);
    expect(storedRow(fake.rows, "job-race").revision_count).toBe(1);
  });

  it("reconciles a legacy transition id and updates that row without creating a canonical duplicate", async () => {
    let clock = "2026-06-01T00:00:00.000Z";
    const fake = makeFakeLineageDb({ now: () => clock });
    const legacyJob = makeRawJob("local_gh_testcorp_123", {
      url: "https://example.com/canonical",
    });
    await upsertRawJobsWithOutcomes(fake.db as never, [legacyJob], { runId: "seed" });

    clock = "2026-06-02T00:00:00.000Z";
    const canonical = makeRawJob("greenhouse_canonical", {
      source_id: "global_gh_testcorp_123",
      url: "https://example.com/canonical",
      title: "Senior Engineer II",
      fetched_at: clock,
    });
    const report = await upsertRawJobsWithOutcomes(fake.db as never, [canonical], {
      runId: "run-1",
    });

    expect(report.outcomes).toEqual([{ id: "local_gh_testcorp_123", outcome: "changed" }]);
    expect(fake.rows.has("greenhouse_canonical")).toBe(false);
    expect(fake.rows.size).toBe(1);
    expect(storedRow(fake.rows, "local_gh_testcorp_123").title).toBe("Senior Engineer II");
    expect(storedRow(fake.rows, "local_gh_testcorp_123").revision_count).toBe(1);
  });
});

describe("upsertRawJobsWithOutcomes failure reporting and latency", () => {
  it("reports an explicit non-persisted remainder when a later chunk fails", async () => {
    const fake = makeFakeLineageDb({ failCalls: [2] });
    const jobs = Array.from({ length: 750 }, (_, i) => makeRawJob(`job-${i}`));

    const report = await upsertRawJobsWithOutcomes(fake.db as never, jobs, { runId: "run-1" });

    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(/Upsert chunk 500-1000: simulated chunk failure/);
    expect(report.outcomes).toHaveLength(500);
    expect(report.nonPersistedIds).toHaveLength(250);
    expect(new Set(report.nonPersistedIds)).toEqual(new Set(jobs.slice(500).map((job) => job.id)));
    expect(fake.rows.size).toBe(500);
  });

  it("reports every job as non-persisted when the legacy lookup fails", async () => {
    const rpc = vi.fn();
    const failingDb = {
      from: () => ({
        select: () => ({
          in: async () => ({ data: null, error: { message: "lookup boom" } }),
        }),
      }),
      rpc,
    };
    const job = makeRawJob("job-lookup", { source_id: "global_gh_testcorp_123" });

    const report = await upsertRawJobsWithOutcomes(failingDb as never, [job], { runId: "run-1" });

    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatch(/legacy ID lookup failed: lookup boom/);
    expect(report.outcomes).toEqual([]);
    expect(report.nonPersistedIds).toEqual(["job-lookup"]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("processes a full 500-row chunk within the mocked latency budget", async () => {
    let clock = "2026-07-01T00:00:00.000Z";
    const fake = makeFakeLineageDb({ now: () => clock });
    const jobs = Array.from({ length: 500 }, (_, i) => makeRawJob(`latency-${i}`));

    const insertStart = performance.now();
    const inserted = await upsertRawJobsWithOutcomes(fake.db as never, jobs, { runId: "run-1" });
    const insertMs = performance.now() - insertStart;

    clock = "2026-07-02T00:00:00.000Z";
    const repeatStart = performance.now();
    const repeated = await upsertRawJobsWithOutcomes(
      fake.db as never,
      jobs.map((job) => ({ ...job, fetched_at: clock })),
      { runId: "run-2" },
    );
    const repeatMs = performance.now() - repeatStart;

    expect(inserted.outcomes).toHaveLength(500);
    expect(inserted.outcomes.every((row) => row.outcome === "inserted")).toBe(true);
    expect(repeated.outcomes).toHaveLength(500);
    expect(repeated.outcomes.every((row) => row.outcome === "unchanged")).toBe(true);
    expect(insertMs).toBeLessThan(2000);
    expect(repeatMs).toBeLessThan(2000);
  });
});
