import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RawJob, ResolvedSettings } from "../types";

vi.mock("../gemini", () => ({
  filterJobsWithGemini: vi.fn(),
}));

import { filterJobsWithGemini } from "../gemini";
const mockGemini = filterJobsWithGemini as ReturnType<typeof vi.fn>;

import {
  buildFeed,
  enabledModes,
  selectPreGeminiCandidates,
  shouldServeDashboardCache,
} from "../dashboard-route";

const testUserId = "test-user-1";
const testDb = {} as unknown as SupabaseClient;

function makeJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    id: "job-1",
    title: "Senior Frontend Engineer",
    company: "Acme",
    location: "London, UK",
    country: "GB",
    country_flag: "🇬🇧",
    url: "https://example.com/job/1",
    description: "We need React and TypeScript skills",
    posted_at: new Date().toISOString(),
    fetched_at: new Date().toISOString(),
    date_unknown: false,
    is_remote: true,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Acme",
    ats_type: "greenhouse",
    created_at: new Date().toISOString(),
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
    gemini_filter_prompt: null,
    scoring_weights: { skill: 0.5, recency: 0.3, relocation: 0.2 },
    score_denominator: 10,
    global_mode_blocked_regions: [],
    global_mode_allowed_locations: [],
    email_alerts_enabled: true,
    salary_reminder_enabled: false,
    ...overrides,
  } as ResolvedSettings;
}

/** dbFunnelCounts fixture -- defaults to matching the input array length, but
 *  tests that need to prove the pass-through contract override it explicitly. */
function makeDbFunnel(
  overrides: Partial<{
    total_fetched: number;
    after_date_filter: number;
    after_workplace_filter: number;
    after_employment_filter: number;
    after_source_country_filter: number;
    after_location_filter: number;
  }> = {},
) {
  return {
    total_fetched: 0,
    after_date_filter: 0,
    after_workplace_filter: 0,
    after_employment_filter: 0,
    after_source_country_filter: 0,
    after_location_filter: 0,
    ...overrides,
  };
}

describe("enabledModes", () => {
  it("returns both modes when both pipelines are enabled", () => {
    expect(enabledModes(makeSettings({ pipeline_local: true, pipeline_global: true }))).toEqual([
      "local",
      "global",
    ]);
  });

  it("returns only local when global is disabled", () => {
    expect(enabledModes(makeSettings({ pipeline_local: true, pipeline_global: false }))).toEqual([
      "local",
    ]);
  });

  it("returns an empty array when both pipelines are disabled", () => {
    expect(enabledModes(makeSettings({ pipeline_local: false, pipeline_global: false }))).toEqual(
      [],
    );
  });
});

describe("shouldServeDashboardCache", () => {
  it("serves a fresh cache for an ordinary dashboard load", () => {
    expect(shouldServeDashboardCache(true, false)).toBe(true);
  });

  it("bypasses a fresh cache for an explicit rebuild", () => {
    expect(shouldServeDashboardCache(true, true)).toBe(false);
  });

  it("does not serve a stale cache", () => {
    expect(shouldServeDashboardCache(false, false)).toBe(false);
  });
});

describe("selectPreGeminiCandidates", () => {
  const settings = makeSettings();

  it("keeps skill-matching jobs and drops those without the user's skills", () => {
    const result = selectPreGeminiCandidates(
      [
        makeJob({ id: "keep", title: "Senior React Engineer" }),
        makeJob({ id: "no-skill", description: "Python backend role, no frontend skills" }),
      ],
      settings,
    );

    expect(result.map((job) => job.id)).toEqual(["keep"]);
  });

  it("applies excluded keywords over the quick-text pass", () => {
    const result = selectPreGeminiCandidates(
      [
        makeJob({ id: "clean", title: "Senior React Engineer" }),
        makeJob({ id: "blocked", title: "Senior React Engineer (agency)" }),
      ],
      makeSettings({ excluded_keywords: ["agency"] }),
    );

    expect(result.map((job) => job.id)).toEqual(["clean"]);
  });

  it("keeps working-student titles when only the description mentions senior roles", () => {
    const result = selectPreGeminiCandidates(
      [
        makeJob({
          id: "student",
          title: "Working Student React Developer",
          description:
            "React and TypeScript role. You will report to a senior engineering manager and staff mentor.",
        }),
        makeJob({
          id: "senior",
          title: "Senior React Engineer",
          description: "React and TypeScript role.",
        }),
      ],
      makeSettings({ seniority_levels: ["junior", "mid"] }),
    );

    expect(result.map((job) => job.id)).toEqual(["student"]);
  });
});

describe("buildFeed", () => {
  const settings = makeSettings();

  beforeEach(() => {
    mockGemini.mockReset();
  });

  it("returns an empty feed when no raw jobs are provided", async () => {
    mockGemini.mockResolvedValue([]);
    const { finalJobs, pipelineLog } = await buildFeed(
      [],
      makeDbFunnel(),
      settings,
      "key-abc",
      testUserId,
      testDb,
    );

    expect(finalJobs).toEqual([]);
    expect(pipelineLog.total_fetched).toBe(0);
    expect(pipelineLog.after_gemini_filter).toBe(0);
    expect(pipelineLog.after_scoring).toBe(0);
  });

  it("skips Gemini and marks jobs not-reviewed when no API key is given", async () => {
    const job = makeJob({ title: "Senior React Engineer" });
    const { finalJobs } = await buildFeed(
      [job],
      makeDbFunnel({
        total_fetched: 1,
        after_date_filter: 1,
        after_workplace_filter: 1,
        after_employment_filter: 1,
        after_location_filter: 1,
      }),
      settings,
      null,
      testUserId,
      testDb,
    );

    expect(mockGemini).not.toHaveBeenCalled();
    expect(finalJobs.length).toBe(1);
    expect(finalJobs[0].gemini_reviewed).toBe(false);
  });

  it("keeps an unknown-country job reviewable without counting it as a confirmed match", async () => {
    const job = makeJob({ country_code: null, country: "Unknown", country_flag: "🌍" });
    const { finalJobs, pipelineLog } = await buildFeed(
      [job],
      makeDbFunnel({ total_fetched: 1, after_location_filter: 1 }),
      makeSettings({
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
          workplace_types: ["remote"],
          employment_types: [],
          source_country_exclusions: [],
        },
      }),
      null,
      testUserId,
      testDb,
    );

    expect(finalJobs).toHaveLength(1);
    expect(finalJobs[0].location_match_status).toBe("uncertain");
    expect(pipelineLog.after_scoring).toBe(0);
  });

  it("calls Gemini when an API key is supplied", async () => {
    const job = makeJob({ title: "Senior React Engineer" });
    mockGemini.mockResolvedValue([
      {
        ...job,
        gemini_pass: true,
        gemini_reason: null,
        gemini_reviewed: true,
        gemini_quota_exhausted: false,
      },
    ]);

    const { finalJobs } = await buildFeed(
      [job],
      makeDbFunnel({ total_fetched: 1, after_date_filter: 1 }),
      settings,
      "user-api-key",
      testUserId,
      testDb,
    );

    expect(mockGemini).toHaveBeenCalledWith("user-api-key", [job], settings, testUserId, testDb);
    expect(finalJobs.length).toBe(1);
    expect(finalJobs[0].gemini_reviewed).toBe(true);
  });

  it("pipeline log counts are consistent with final job list length", async () => {
    const job = makeJob({ title: "Senior React Engineer" });
    mockGemini.mockResolvedValue([
      {
        ...job,
        gemini_pass: true,
        gemini_reason: null,
        gemini_reviewed: true,
        gemini_quota_exhausted: false,
      },
    ]);

    const { finalJobs, pipelineLog } = await buildFeed(
      [job],
      makeDbFunnel({
        total_fetched: 1,
        after_date_filter: 1,
        after_workplace_filter: 1,
        after_employment_filter: 1,
        after_location_filter: 1,
      }),
      settings,
      "key",
      testUserId,
      testDb,
    );

    expect(pipelineLog.total_fetched).toBe(1);
    expect(pipelineLog.after_date_filter).toBe(1);
    expect(pipelineLog.after_workplace_filter).toBe(1);
    expect(pipelineLog.after_employment_filter).toBe(1);
    expect(pipelineLog.after_location_filter).toBe(1);
    expect(pipelineLog.after_settings_filter).toBe(1);
    expect(pipelineLog.after_gemini_filter).toBe(1);
    expect(pipelineLog.after_scoring).toBe(finalJobs.length);
  });

  it("drops jobs with total_score ≤ 0 from the final feed", async () => {
    const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
    const staleZeroSkillJob = makeJob({
      title: "COBOL Programmer",
      description: "Needs COBOL experience only",
      posted_at: oldDate,
      fetched_at: oldDate,
      date_unknown: false,
    });
    const settingsWideAge = makeSettings({
      job_age_days: 365,
      required_keywords: [],
      expert_skills: ["React"],
    });
    mockGemini.mockResolvedValue([
      {
        ...staleZeroSkillJob,
        gemini_pass: true,
        gemini_reason: null,
        gemini_reviewed: true,
        gemini_quota_exhausted: false,
      },
    ]);

    const { finalJobs, pipelineLog } = await buildFeed(
      [staleZeroSkillJob],
      makeDbFunnel({ total_fetched: 1, after_date_filter: 1 }),
      settingsWideAge,
      "key",
      testUserId,
      testDb,
    );

    expect(finalJobs).toHaveLength(0);
    expect(pipelineLog.after_gemini_filter).toBe(1);
    expect(pipelineLog.after_scoring).toBe(0);
  });

  it("keeps a recent job with zero skill match (non-zero recency keeps total_score > 0)", async () => {
    const recentZeroSkillJob = makeJob({
      title: "COBOL Programmer",
      description: "Needs COBOL experience only",
    });
    const settingsNoMatch = makeSettings({ required_keywords: [], expert_skills: ["React"] });
    mockGemini.mockResolvedValue([
      {
        ...recentZeroSkillJob,
        gemini_pass: true,
        gemini_reason: null,
        gemini_reviewed: true,
        gemini_quota_exhausted: false,
      },
    ]);

    const { finalJobs } = await buildFeed(
      [recentZeroSkillJob],
      makeDbFunnel({ total_fetched: 1, after_date_filter: 1 }),
      settingsNoMatch,
      "key",
      testUserId,
      testDb,
    );

    expect(finalJobs).toHaveLength(1);
    expect(finalJobs[0].recency_score).toBeGreaterThan(0);
    expect(finalJobs[0].total_score).toBeGreaterThan(0);
  });

  it("applies all text settings and global-mode gates before Gemini", async () => {
    const validJob = makeJob({ mode: "local", location: "Erlangen, Germany" });
    const excludedJob = makeJob({
      id: "excluded",
      title: "Senior Backend Engineer",
      mode: "local",
    });
    const blacklistedJob = makeJob({ id: "blacklisted", location: "US only" });
    const blockedGlobalJob = makeJob({
      id: "blocked-global",
      mode: "global",
      location: "United States only",
    });
    const restrictiveSettings = makeSettings({
      excluded_keywords: ["backend"],
      blacklisted_locations: ["us only"],
      global_mode_allowed_locations: [],
      global_mode_blocked_regions: ["united states only"],
    });

    const { finalJobs, pipelineLog } = await buildFeed(
      [validJob, excludedJob, blacklistedJob, blockedGlobalJob],
      makeDbFunnel({ total_fetched: 4, after_date_filter: 4 }),
      restrictiveSettings,
      null,
      testUserId,
      testDb,
    );

    expect(finalJobs.map((job) => job.id)).toEqual([validJob.id]);
    expect(pipelineLog.after_settings_filter).toBe(1);
    expect(mockGemini).not.toHaveBeenCalled();
  });
});

describe("buildFeed - DB-prefiltered input contract", () => {
  const settings = makeSettings();

  beforeEach(() => {
    mockGemini.mockReset();
  });

  it("passes total_fetched/after_date_filter through from dbFunnelCounts unchanged, not derived from the array", async () => {
    const job = makeJob({ title: "Senior React Engineer" });
    mockGemini.mockResolvedValue([
      {
        ...job,
        gemini_pass: true,
        gemini_reason: null,
        gemini_reviewed: true,
        gemini_quota_exhausted: false,
      },
    ]);

    const { pipelineLog } = await buildFeed(
      [job],
      makeDbFunnel({ total_fetched: 500, after_date_filter: 42 }),
      settings,
      "key",
      testUserId,
      testDb,
    );

    expect(pipelineLog.total_fetched).toBe(500);
    expect(pipelineLog.after_date_filter).toBe(42);
  });

  it("preserves the server-side profile stages separately from exact text checks", async () => {
    const job = makeJob({ title: "Senior React Engineer" });
    const { pipelineLog } = await buildFeed(
      [job],
      makeDbFunnel({
        total_fetched: 500,
        after_date_filter: 100,
        after_workplace_filter: 80,
        after_employment_filter: 60,
        after_source_country_filter: 50,
        after_location_filter: 40,
      }),
      settings,
      null,
      testUserId,
      testDb,
    );

    expect(pipelineLog).toMatchObject({
      total_fetched: 500,
      after_date_filter: 100,
      after_workplace_filter: 80,
      after_employment_filter: 60,
      after_source_country_filter: 50,
      after_location_filter: 40,
      after_settings_filter: 1,
    });
  });

  it("rejects a job that arrives from the DB pool but fails exact keyword matching", async () => {
    const longDescription = "React " + "filler ".repeat(100);
    const job = makeJob({
      title: "Senior Frontend Engineer",
      description: longDescription,
    });
    const settingsWithRequired = makeSettings({
      required_keywords: ["react"],
      expert_skills: ["filler"],
      secondary_skills: [],
    });

    const { finalJobs, pipelineLog } = await buildFeed(
      [job],
      makeDbFunnel({ total_fetched: 1, after_date_filter: 1 }),
      settingsWithRequired,
      null,
      testUserId,
      testDb,
    );

    expect(finalJobs).toHaveLength(0);
    expect(pipelineLog.after_settings_filter).toBe(0);
  });
});
