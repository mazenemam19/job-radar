import { describe, it, expect, vi, beforeEach } from "vitest";
import type { RawJob, ResolvedSettings } from "../types";

vi.mock("../gemini", () => ({
  filterJobsWithGemini: vi.fn(),
}));

vi.mock("../raw-jobs-query", () => ({
  fetchFilteredRawJobs: vi.fn(),
}));

vi.mock("../gemini-review-cache", () => ({
  hashPrompt: vi.fn(() => "prompt-hash"),
  loadCachedDecisions: vi.fn(() => Promise.resolve(new Map())),
}));

import { fetchFilteredRawJobs } from "../raw-jobs-query";
import { loadCachedDecisions } from "../gemini-review-cache";
import { computeEmailCandidateSet, recordEmailedCandidates } from "../cron/email-candidates";

function makeJob(overrides: Partial<RawJob> = {}): RawJob {
  const now = new Date().toISOString();
  const id = overrides.id ?? "job-1";
  return {
    id,
    title: "Senior Frontend Engineer",
    company: "Acme",
    location: "Berlin, Germany",
    country: "Germany",
    country_flag: "🇩🇪",
    url: `https://example.com/jobs/${id}`,
    description: "We need React and TypeScript skills",
    posted_at: now,
    fetched_at: now,
    date_unknown: false,
    is_remote: true,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Acme",
    ats_type: "greenhouse",
    created_at: now,
    ...overrides,
  };
}

function makeSettings(overrides: Partial<ResolvedSettings> = {}): ResolvedSettings {
  return {
    expert_skills: ["React", "TypeScript"],
    secondary_skills: [],
    bonus_skills: [],
    job_age_days: 30,
    pipeline_local: true,
    pipeline_global: true,
    seniority_levels: ["senior"],
    junior_keywords: ["junior", "entry"],
    mid_keywords: ["mid", "intermediate"],
    senior_keywords: ["senior", "lead"],
    staff_keywords: ["staff", "principal"],
    excluded_keywords: [],
    required_keywords: [],
    blacklisted_locations: [],
    gemini_filter_prompt: "Keep senior frontend roles",
    scoring_weights: { skill: 0.5, recency: 0.3, relocation: 0.2 },
    score_denominator: 10,
    global_mode_blocked_regions: [],
    global_mode_allowed_locations: [],
    email_alerts_enabled: true,
    salary_reminder_enabled: false,
    ...overrides,
  } as ResolvedSettings;
}

/** Thenable chain for the emailed-candidates select: from → select → eq → in. */
function makeDb(
  emailedRows: Array<{ job_id: string; raw_jobs: { url: string } | null }> | null,
  upsertError: Error | null = null,
) {
  const upsert = vi.fn().mockResolvedValue({ error: upsertError });
  const from = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        in: vi.fn().mockResolvedValue({ data: emailedRows, error: null }),
      }),
    }),
    upsert,
  });
  return { from, upsert };
}

describe("computeEmailCandidateSet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadCachedDecisions).mockResolvedValue(new Map());
  });

  it("returns an empty set when the pool has no candidates", async () => {
    vi.mocked(fetchFilteredRawJobs).mockResolvedValue({
      jobs: [makeJob({ description: "No relevant skills here", id: "job-x" })],
      funnel: {
        total_fetched: 1,
        after_date_filter: 1,
        after_workplace_filter: 1,
        after_employment_filter: 1,
        after_source_country_filter: 1,
        after_location_filter: 1,
      },
    });

    const result = await computeEmailCandidateSet(makeDb(null) as never, "user-1", makeSettings());

    expect(result.jobs).toEqual([]);
    expect(result.candidateCount).toBe(0);
  });

  it("scores fresh candidates, sorts by score, and caps at the top N", async () => {
    const jobs = Array.from({ length: 12 }, (_, i) =>
      makeJob({ id: `job-${i}`, title: `Senior Engineer ${i}` }),
    );
    vi.mocked(fetchFilteredRawJobs).mockResolvedValue({
      jobs,
      funnel: {
        total_fetched: 12,
        after_date_filter: 12,
        after_workplace_filter: 12,
        after_employment_filter: 12,
        after_source_country_filter: 12,
        after_location_filter: 12,
      },
    });

    const result = await computeEmailCandidateSet(makeDb(null) as never, "user-1", makeSettings());

    expect(result.jobs).toHaveLength(10);
    expect(result.remainingCount).toBe(2);
    expect(result.candidateCount).toBe(12);
    for (let i = 1; i < result.jobs.length; i++) {
      expect(result.jobs[i - 1].total_score).toBeGreaterThanOrEqual(result.jobs[i].total_score);
    }
    for (const job of result.jobs) {
      expect(job.gemini_reviewed).toBe(false);
      expect(job.gemini_pass).toBe(true);
    }
  });

  it("excludes jobs already emailed to this user", async () => {
    const jobs = [makeJob({ id: "job-a" }), makeJob({ id: "job-b" }), makeJob({ id: "job-c" })];
    vi.mocked(fetchFilteredRawJobs).mockResolvedValue({
      jobs,
      funnel: {
        total_fetched: 3,
        after_date_filter: 3,
        after_workplace_filter: 3,
        after_employment_filter: 3,
        after_source_country_filter: 3,
        after_location_filter: 3,
      },
    });

    const db = makeDb([{ job_id: "job-b", raw_jobs: { url: jobs[1].url } }]);
    const result = await computeEmailCandidateSet(db as never, "user-1", makeSettings());

    expect(result.jobs.map((job) => job.id)).toEqual(["job-a", "job-c"]);
    expect(result.candidateCount).toBe(3);
  });

  it("excludes a re-listed posting whose canonical URL was already emailed", async () => {
    const jobs = [
      makeJob({ id: "job-old", url: "https://example.com/jobs/42" }),
      makeJob({ id: "job-new", url: "https://example.com/jobs/42?utm_source=radar" }),
    ];
    vi.mocked(fetchFilteredRawJobs).mockResolvedValue({
      jobs,
      funnel: {
        total_fetched: 2,
        after_date_filter: 2,
        after_workplace_filter: 2,
        after_employment_filter: 2,
        after_source_country_filter: 2,
        after_location_filter: 2,
      },
    });

    // The old row was emailed under its own id; the tracking-parameter twin
    // is the same posting and must not re-announce it.
    const db = makeDb([{ job_id: "job-old", raw_jobs: { url: jobs[0].url } }]);
    const result = await computeEmailCandidateSet(db as never, "user-1", makeSettings());

    expect(result.jobs).toEqual([]);
    expect(result.candidateCount).toBe(2);
  });

  it("leaves location-uncertain postings out of the announced set", async () => {
    const jobs = [
      makeJob({ id: "job-confirmed", country_code: "DE" }),
      makeJob({ id: "job-uncertain", country_code: null }),
    ];
    vi.mocked(fetchFilteredRawJobs).mockResolvedValue({
      jobs,
      funnel: {
        total_fetched: 2,
        after_date_filter: 2,
        after_workplace_filter: 2,
        after_employment_filter: 2,
        after_source_country_filter: 2,
        after_location_filter: 2,
      },
    });

    const settings = makeSettings({
      search_profile: {
        locations: [
          {
            country_code: "DE",
            country_name: "Germany",
            cities: [],
            country_wide: true,
            remote_countrywide: true,
          },
        ],
        workplace_types: [],
        employment_types: [],
        source_country_exclusions: [],
      },
    });
    const result = await computeEmailCandidateSet(makeDb(null) as never, "user-1", settings);

    // Same split the dashboard makes: unknown country + pinned profile =
    // "Location needs review", not a confirmed match to announce.
    expect(result.jobs.map((job) => job.id)).toEqual(["job-confirmed"]);
    expect(result.candidateCount).toBe(2);
  });

  it("drops jobs the non-Gemini gates reject before emailing", async () => {
    const jobs = [
      makeJob({ id: "job-keep" }),
      makeJob({ id: "job-excluded", title: "Senior React Engineer (agency)" }),
    ];
    vi.mocked(fetchFilteredRawJobs).mockResolvedValue({
      jobs,
      funnel: {
        total_fetched: 2,
        after_date_filter: 2,
        after_workplace_filter: 2,
        after_employment_filter: 2,
        after_source_country_filter: 2,
        after_location_filter: 2,
      },
    });

    // Excluded keywords are whole-word title matches (passesExcludedKeywordsGate).
    const settings = makeSettings({ excluded_keywords: ["agency"] });
    const result = await computeEmailCandidateSet(makeDb(null) as never, "user-1", settings);

    expect(result.jobs.map((job) => job.id)).toEqual(["job-keep"]);
    expect(result.candidateCount).toBe(1);
  });

  it("annotates with cached AI-filter decisions without calling Gemini", async () => {
    const jobs = [makeJob({ id: "job-a" }), makeJob({ id: "job-b" })];
    vi.mocked(fetchFilteredRawJobs).mockResolvedValue({
      jobs,
      funnel: {
        total_fetched: 2,
        after_date_filter: 2,
        after_workplace_filter: 2,
        after_employment_filter: 2,
        after_source_country_filter: 2,
        after_location_filter: 2,
      },
    });
    vi.mocked(loadCachedDecisions).mockResolvedValue(
      new Map([
        ["job-a", { pass: true, reason: null }],
        ["job-b", { pass: false, reason: "not a fit" }],
      ]),
    );

    const db = makeDb(null);
    const result = await computeEmailCandidateSet(db as never, "user-1", makeSettings());

    expect(loadCachedDecisions).toHaveBeenCalledWith(
      db,
      "user-1",
      ["job-a", "job-b"],
      "prompt-hash",
    );
    expect(result.aiFilterPassedCount).toBe(1);
  });
});

describe("recordEmailedCandidates", () => {
  it("upserts one row per job id for the user", async () => {
    const db = makeDb(null);
    await recordEmailedCandidates(db as never, "user-1", ["job-a", "job-b"]);

    expect(db.upsert).toHaveBeenCalledWith(
      [
        { user_id: "user-1", job_id: "job-a", emailed_at: expect.any(String) },
        { user_id: "user-1", job_id: "job-b", emailed_at: expect.any(String) },
      ],
      { onConflict: "user_id,job_id", ignoreDuplicates: true },
    );
  });

  it("does not touch the database for an empty list", async () => {
    const db = makeDb(null);
    await recordEmailedCandidates(db as never, "user-1", []);

    expect(db.from).not.toHaveBeenCalled();
  });
});
