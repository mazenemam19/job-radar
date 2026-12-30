import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ATSCompanyRow, ResolvedSettings } from "../types";
import { ADVANCE_MS, jsonResponse, listResponse, listing } from "./smart-recruiters-fixtures";

describe("fetchSmartRecruiters -> selectPreGeminiCandidates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("produces a real-shaped posting whose role text is in the first 2,000 chars and passes pre-Gemini selection", async () => {
    const longCompanyBoilerplate = "Company boilerplate ".repeat(180);
    const detail = {
      jobAd: {
        sections: {
          companyDescription: {
            title: "Company Description",
            text: `<p>${longCompanyBoilerplate}</p>`,
          },
          jobDescription: {
            title: "Job Description",
            text: "<p>Own the product vision as a Senior React and TypeScript engineer.</p>",
          },
          qualifications: {
            title: "Qualifications",
            text:
              "<ul><li>GraphQL and Next.js delivery experience.</li>" +
              `<li>${"Required product engineering experience. ".repeat(50)}</li></ul>`,
          },
          additionalInformation: {
            title: "Additional Information",
            text: "<p>Sydney hybrid role.</p>",
          },
        },
      },
    };
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/"))
        return Promise.resolve(listResponse([listing("1", { name: "Senior React Engineer" })]));
      return Promise.resolve(jsonResponse(detail));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { fetchCompany } = await import("../ats-bridge");
    const { selectPreGeminiCandidates } = await import("../dashboard-route");
    const row: ATSCompanyRow = {
      id: "company-1",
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
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };
    const settings: ResolvedSettings = {
      expert_skills: ["React", "TypeScript"],
      secondary_skills: ["GraphQL"],
      bonus_skills: [],
      job_age_days: 30,
      pipeline_local: false,
      pipeline_global: true,
      seniority_levels: ["senior"],
      junior_keywords: ["junior", "entry"],
      mid_keywords: ["mid", "intermediate"],
      senior_keywords: ["senior", "lead"],
      staff_keywords: ["staff", "principal"],
      excluded_keywords: [],
      required_keywords: ["React", "TypeScript"],
      blacklisted_locations: [],
      gemini_filter_prompt: "",
      scoring_weights: { skill: 0.5, recency: 0.3, relocation: 0.2 },
      score_denominator: 10,
      global_mode_blocked_regions: [],
      global_mode_allowed_locations: [],
      email_alerts_enabled: true,
      salary_reminder_enabled: false,
    };

    const pending = fetchCompany(row, "global");
    await vi.advanceTimersByTimeAsync(ADVANCE_MS);
    const fetched = await pending;

    expect(fetched.error).toBeNull();
    expect(fetched.jobs).toHaveLength(1);
    expect(fetched.warnings).toBeUndefined();
    const description = fetched.jobs[0].description;
    expect(description.indexOf("Job Description\n")).toBe(0);
    expect(description.indexOf("Qualifications\n")).toBeLessThan(2_000);
    expect(description.indexOf("Company Description\n")).toBeGreaterThan(2_000);
    const firstWindow = description.slice(0, 2_000);
    expect(firstWindow).toContain("Senior React and TypeScript engineer");
    expect(firstWindow).toContain("GraphQL and Next.js delivery experience");

    const candidates = selectPreGeminiCandidates(fetched.jobs, settings);
    expect(candidates.map((job) => job.id)).toEqual([fetched.jobs[0].id]);
  });
});
