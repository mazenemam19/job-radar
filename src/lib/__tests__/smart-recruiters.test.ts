import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  htmlResponse,
  jsonResponse,
  listResponse,
  listing,
  liveShapedDetail,
  runFetch,
} from "./smart-recruiters-fixtures";

describe("parseSmartRecruitersDetail", () => {
  it("parses live-shaped sections from .text in priority order with labels and stripped HTML", async () => {
    const { parseSmartRecruitersDetail } = await import("../sources/ats/smart-recruiters");
    const parsed = parseSmartRecruitersDetail(liveShapedDetail());

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected parsed detail");
    const description = parsed.description;

    expect(description.indexOf("Job Description\n")).toBe(0);
    expect(description.indexOf("Qualifications\n")).toBeGreaterThan(
      description.indexOf("Job Description\n"),
    );
    expect(description.indexOf("Additional Information\n")).toBeGreaterThan(
      description.indexOf("Qualifications\n"),
    );
    expect(description.indexOf("Company Description\n")).toBeGreaterThan(
      description.indexOf("Additional Information\n"),
    );
    expect(description).toContain("Build React and TypeScript products.");
    expect(description).toContain("Hands-on GraphQL experience.");
    expect(description).not.toMatch(/<\/?[a-z][^>]*>/i);
  });

  it("falls back to canonical labels when a section title is missing or blank", async () => {
    const { parseSmartRecruitersDetail } = await import("../sources/ats/smart-recruiters");
    const parsed = parseSmartRecruitersDetail({
      jobAd: {
        sections: {
          jobDescription: { text: "<p>Role text</p>" },
          qualifications: { title: "  ", text: "<p>Qualification text</p>" },
        },
      },
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected parsed detail");
    expect(parsed.description).toBe(
      "Job Description\nRole text\n\nQualifications\nQualification text",
    );
  });

  it.each([
    ["missing payload", null, "schema"],
    ["missing jobAd", {}, "schema"],
    ["missing sections", { jobAd: {} }, "schema"],
    [
      "legacy .content section only",
      { jobAd: { sections: { jobDescription: { content: "old" } } } },
      "blank",
    ],
    ["empty sections", { jobAd: { sections: {} } }, "blank"],
    [
      "all blank HTML sections",
      {
        jobAd: {
          sections: {
            jobDescription: { title: "Job Description", text: "<p>   </p>" },
            qualifications: { title: "Qualifications", text: "<ul><li>&nbsp;</li></ul>" },
          },
        },
      },
      "blank",
    ],
    [
      "malformed section text",
      { jobAd: { sections: { jobDescription: { title: "Job Description", text: 42 } } } },
      "schema",
    ],
    [
      "null section text",
      { jobAd: { sections: { jobDescription: { title: "Job Description", text: null } } } },
      "schema",
    ],
  ] as const)("treats %s as unusable detail text", async (_name, payload, reason) => {
    const { parseSmartRecruitersDetail } = await import("../sources/ats/smart-recruiters");
    expect(parseSmartRecruitersDetail(payload)).toEqual({ ok: false, reason });
  });
});

describe("fetchSmartRecruiters list handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("hydrates valid live-shaped details and reports no warning when all succeed", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (!url.includes("/postings/")) return Promise.resolve(listResponse([listing("1")]));
      return Promise.resolve(jsonResponse(liveShapedDetail()));
    });

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(true);
    expect(result.warnings).toBeUndefined();
    expect(result.rawCount).toBe(1);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0].description).toContain("Job Description\n");
    expect(result.jobs[0].description).toContain("Build React and TypeScript products.");
    expect(result.jobs[0].employmentTypes).toContain("full_time");
    expect(result.jobs[0].description.indexOf("Company Description\n")).toBeGreaterThan(
      result.jobs[0].description.indexOf("Qualifications\n"),
    );
  });

  it("returns a source error and never fetches details when the list fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: "boom" }, 500));

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.error).toBe("HTTP 500");
    expect(result.jobs).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/postings");
  });

  it("returns a source error when the list body is not valid JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(htmlResponse("<html>blocked</html>"));

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("Non-JSON response");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns a source error when the list response shape is invalid", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ content: "nope" }));

    const result = await runFetch(fetchMock);

    expect(result.ok).toBe(false);
    expect(result.error).toBe("Invalid SmartRecruiters list response shape");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
