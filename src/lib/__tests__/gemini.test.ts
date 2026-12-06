// src/lib/__tests__/gemini.test.ts
// Coverage for index-based matching: Gemini responses are matched to
// jobs by positional index, not by echoing the job ID.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { filterJobsWithGemini, generateApplicationStrategy } from "../gemini";
import { callWithModelFallback } from "../gemini-model-fallback";
import type { RawJob } from "../types";

const { generateContentMock } = vi.hoisted(() => ({ generateContentMock: vi.fn() }));

vi.mock("@google/genai", () => ({
  GoogleGenAI: vi.fn().mockImplementation(function GoogleGenAI() {
    return { models: { generateContent: generateContentMock } };
  }),
}));

// Minimal chainable mock matching exactly the shape gemini.ts calls:
//   .from(...).select(...).eq(...).eq(...).in(...)   -- cache read
//   .from(...).upsert(...)                            -- cache write

function makeMockDb(
  options: {
    cachedRows?: Array<{ job_id: string; gemini_pass: boolean; gemini_reason: string | null }>;
    selectError?: { message: string } | null;
    upsertError?: { message: string } | null;
  } = {},
) {
  const upsertMock = vi.fn().mockResolvedValue({ error: options.upsertError ?? null });
  const inMock = vi
    .fn()
    .mockResolvedValue({ data: options.cachedRows ?? [], error: options.selectError ?? null });
  const eq2Mock = vi.fn(() => ({ in: inMock }));
  const eq1Mock = vi.fn(() => ({ eq: eq2Mock }));
  const selectMock = vi.fn(() => ({ eq: eq1Mock }));
  const fromMock = vi.fn(() => ({ select: selectMock, upsert: upsertMock }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from: fromMock, __upsertMock: upsertMock, __inMock: inMock } as any;
}

function makeJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    id: "visa_gh_acme_1",
    title: "Senior Frontend Engineer",
    company: "Acme Corp",
    location: "London, UK",
    country: "GB",
    country_flag: "🇬🇧",
    url: "https://jobs.example.com/1",
    description: "We need a React and TypeScript expert",
    posted_at: new Date().toISOString(),
    fetched_at: new Date().toISOString(),
    date_unknown: false,
    is_remote: false,
    salary: null,
    mode: "global",
    visa_sponsorship: false,
    source_name: "Acme",
    ats_type: "greenhouse",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

const settings = { gemini_filter_prompt: "Evaluate for fit." };

describe("filterJobsWithGemini — index-based matching", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    generateContentMock.mockReset();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("maps complete responses to the right jobs by idx, not id", async () => {
    const jobs = [
      makeJob({ id: "visa_gh_acme_1", title: "Frontend Engineer" }),
      makeJob({ id: "visa_lever_globex_2", title: "Sales Manager" }),
    ];
    generateContentMock.mockResolvedValue({
      text: JSON.stringify([
        { idx: 0, pass: true, reason: "Strong React match" },
        { idx: 1, pass: false, reason: "Not an engineering role" },
      ]),
    });

    const result = await filterJobsWithGemini("key", jobs, settings, "user-1", makeMockDb());

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("visa_gh_acme_1");
    expect(result[0].gemini_reason).toBe("Strong React match");
    expect(result[0].gemini_reviewed).toBe(true);
  });

  it("fails open and logs loudly when some idx are missing from the response", async () => {
    const jobs = [makeJob({ id: "a" }), makeJob({ id: "b" })];
    generateContentMock.mockResolvedValue({
      text: JSON.stringify([{ idx: 0, pass: true, reason: "Good fit" }]),
      // idx 1 never comes back
    });

    const result = await filterJobsWithGemini("key", jobs, settings, "user-1", makeMockDb());

    // job "b" still fails open (passes), but it's now logged instead of silent
    expect(result.map((j) => j.id).sort()).toEqual(["a", "b"]);
    const bResult = result.find((j) => j.id === "b");
    expect(bResult?.gemini_reason).toBeNull();
    expect(bResult?.gemini_reviewed).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("ignores out-of-range or duplicate idx without crashing, and logs them", async () => {
    const jobs = [makeJob({ id: "a" })];
    generateContentMock.mockResolvedValue({
      text: JSON.stringify([
        { idx: 5, pass: true, reason: "garbage idx" },
        { idx: 0, pass: true, reason: "real decision" },
        { idx: 0, pass: false, reason: "duplicate, should be ignored" },
      ]),
    });

    const result = await filterJobsWithGemini("key", jobs, settings, "user-1", makeMockDb());

    expect(result).toHaveLength(1);
    expect(result[0].gemini_reason).toBe("real decision");
    expect(result[0].gemini_reviewed).toBe(true);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("falls back to gemini-unavailable when the SDK call throws", async () => {
    const jobs = [makeJob({ id: "a" })];
    generateContentMock.mockRejectedValue(new Error("API_KEY_INVALID"));

    const result = await filterJobsWithGemini("key", jobs, settings, "user-1", makeMockDb());

    expect(result).toHaveLength(1);
    expect(result[0].gemini_reason).toBe("gemini-unavailable");
    expect(result[0].gemini_reviewed).toBe(false);
    expect(result[0].gemini_quota_exhausted).toBe(false);
  });

  it("flags gemini_quota_exhausted when every model in the queue hits a 429/quota error", async () => {
    const jobs = [makeJob({ id: "a" })];
    generateContentMock.mockRejectedValue(new Error("429 RESOURCE_EXHAUSTED: quota exceeded"));

    const result = await filterJobsWithGemini("key", jobs, settings, "user-1", makeMockDb());

    expect(result).toHaveLength(1);
    expect(result[0].gemini_pass).toBe(true);
    expect(result[0].gemini_reason).toBe("gemini-quota-exhausted");
    expect(result[0].gemini_reviewed).toBe(false);
    expect(result[0].gemini_quota_exhausted).toBe(true);
  });

  it("does NOT flag gemini_quota_exhausted when failures are a mix of quota and other errors", async () => {
    const jobs = [makeJob({ id: "a" })];
    // Some models hit quota, but not all — the overall failure isn't purely quota-caused.
    generateContentMock
      .mockRejectedValueOnce(new Error("429 quota exceeded"))
      .mockRejectedValueOnce(new Error("500 internal server error"))
      .mockRejectedValueOnce(new Error("429 quota exceeded"))
      .mockRejectedValueOnce(new Error("500 internal server error"))
      .mockRejectedValueOnce(new Error("429 quota exceeded"));

    const result = await filterJobsWithGemini("key", jobs, settings, "user-1", makeMockDb());

    expect(result).toHaveLength(1);
    expect(result[0].gemini_reason).toBe("gemini-unavailable");
    expect(result[0].gemini_quota_exhausted).toBe(false);
  });

  it("handles malformed/non-JSON responses without crashing", async () => {
    const jobs = [makeJob({ id: "a" })];
    generateContentMock.mockResolvedValue({ text: "not json at all" });

    const result = await filterJobsWithGemini("key", jobs, settings, "user-1", makeMockDb());

    // fails open since no decisions parsed
    expect(result).toHaveLength(1);
    expect(result[0].gemini_pass).toBe(true);
    expect(result[0].gemini_reason).toBeNull();
    expect(result[0].gemini_reviewed).toBe(false);
  });
});

describe("generateApplicationStrategy", () => {
  const job = { title: "Frontend Engineer", company: "Acme", description: "React role" };
  const skills = ["React", "TypeScript"];

  beforeEach(() => {
    generateContentMock.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns strategies and the model that produced them", async () => {
    generateContentMock.mockResolvedValue({
      text: JSON.stringify(["Highlight your React experience", "Ask about the team's stack"]),
    });

    const result = await generateApplicationStrategy("key", job, skills);

    expect(result.strategies).toEqual([
      "Highlight your React experience",
      "Ask about the team's stack",
    ]);
    expect(result.model_used).toBe("gemini-3.5-flash");
  });

  it("falls back to the next model on failure and reports it as model_used", async () => {
    generateContentMock
      .mockRejectedValueOnce(new Error("500 internal server error"))
      .mockResolvedValueOnce({ text: JSON.stringify(["Bullet one"]) });

    const result = await generateApplicationStrategy("key", job, skills);

    expect(result.model_used).toBe("gemini-3.1-flash-lite-preview");
    expect(result.strategies).toEqual(["Bullet one"]);
  });

  it("throws immediately on an invalid API key without trying other models", async () => {
    generateContentMock.mockRejectedValue(new Error("API_KEY_INVALID"));

    await expect(generateApplicationStrategy("bad-key", job, skills)).rejects.toThrow(
      "API_KEY_INVALID",
    );
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it("throws a quota-exhausted error when every model hits 429", async () => {
    generateContentMock.mockRejectedValue(new Error("429 RESOURCE_EXHAUSTED"));

    await expect(generateApplicationStrategy("key", job, skills)).rejects.toThrow("quota");
    // MODEL_QUEUE isn't exported; 5 is its current length (gemini-3.1-pro-preview
    // was removed 2026-07-15 and replaced with gemini-3.5-flash — see
    // gemini-model-fallback.ts) — asserts every model in the queue was tried
    // before giving up.
    expect(generateContentMock).toHaveBeenCalledTimes(5);
  });
});

describe("callWithModelFallback — model timeouts", () => {
  beforeEach(() => {
    generateContentMock.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tries the next model when one model's own timeout expires", async () => {
    generateContentMock
      .mockImplementationOnce(
        ({ config }: { config: { abortSignal: AbortSignal } }) =>
          new Promise((_, reject) => {
            config.abortSignal.addEventListener("abort", () => reject(new Error("AbortError")), {
              once: true,
            });
          }),
      )
      .mockResolvedValueOnce({ text: "accepted" });

    const result = await callWithModelFallback(
      "key",
      0,
      "prompt",
      (text) => (text === "accepted" ? text : null),
      "test",
      "All models exhausted",
      { timeoutMs: 1_000, perModelTimeoutMs: 10 },
    );

    expect(result).toEqual({ value: "accepted", model: "gemini-3.1-flash-lite-preview" });
    expect(generateContentMock).toHaveBeenCalledTimes(2);
  });
});
