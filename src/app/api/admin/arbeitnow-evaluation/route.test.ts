import { beforeEach, expect, it, vi } from "vitest";
import {
  fixtureComparisonJobs,
  fixtureJobs,
  fixtureSettings,
} from "@/lib/__tests__/fixtures/arbeitnow-evaluation/fixture";
import { hashPrompt } from "@/lib/gemini-review-cache";

const mockRequireAdmin = vi.fn();
const mockGetDefaultSettings = vi.fn();
const mockDb = { from: vi.fn(), rpc: vi.fn() };
const queryCalls: Record<string, ReturnType<typeof vi.fn>[]> = {};
let rawJobsCall = 0;
let reviewRows: unknown[] = [];
let rawJobsError: { message: string } | null = null;

function makeChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  const methods = [
    "select",
    "eq",
    "neq",
    "or",
    "gte",
    "lte",
    "order",
    "limit",
    "range",
    "in",
    "update",
    "insert",
    "delete",
  ];
  for (const method of methods) {
    const fn = vi.fn();
    fn.mockReturnValue(chain);
    (queryCalls[method] ??= []).push(fn);
    chain[method] = fn;
  }
  chain.then = (
    onfulfilled?: ((value: { data: unknown; error: unknown }) => unknown) | null,
    onrejected?: ((reason: unknown) => unknown) | null,
  ) => Promise.resolve(result).then(onfulfilled ?? undefined, onrejected ?? undefined);
  return chain;
}

function comparisonRow(job: (typeof fixtureComparisonJobs)[number]) {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    city: job.city,
    country_code: job.countryCode,
    url: job.url,
    posted_at: job.postedAt,
    fetched_at: job.fetchedAt,
    date_unknown: job.dateUnknown,
    ats_type: job.atsType,
    source_name: job.sourceName,
  };
}

function defaultsRow() {
  const base = { ...fixtureSettings };
  delete (base as { search_profile?: unknown }).search_profile;
  return { ...base, id: 1, updated_at: "2026-12-29T00:00:00.000Z" };
}

vi.mock("@/lib/auth", () => ({ requireAdmin: mockRequireAdmin }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mockDb }));
vi.mock("@/lib/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/settings")>();
  return { ...actual, getDefaultSettings: mockGetDefaultSettings };
});

const WINDOW_URL =
  "http://localhost/api/admin/arbeitnow-evaluation?windowStart=2026-12-01T00:00:00.000Z&windowEnd=2026-12-29T00:00:00.000Z";

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(queryCalls)) delete queryCalls[key];
  rawJobsCall = 0;
  reviewRows = [];
  rawJobsError = null;
  mockRequireAdmin.mockResolvedValue(null);
  mockGetDefaultSettings.mockResolvedValue(defaultsRow());
  mockDb.from.mockImplementation((table: string) => {
    if (table === "raw_jobs") {
      rawJobsCall++;
      if (rawJobsError) return makeChain({ data: null, error: rawJobsError });
      return makeChain({
        data: rawJobsCall === 1 ? fixtureJobs : fixtureComparisonJobs.map(comparisonRow),
        error: null,
      });
    }
    if (table === "user_job_gemini_reviews") {
      return makeChain({ data: reviewRows, error: null });
    }
    return makeChain({ data: [], error: null });
  });
});

it("rejects non-admin requests without reading DB, settings, or network", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
  const { GET } = await import("./route");
  const response = await GET(new Request(WINDOW_URL));
  expect(response.status).toBe(403);
  expect(mockDb.from).not.toHaveBeenCalled();
  expect(mockGetDefaultSettings).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

it("validates explicit frozen window parameters", async () => {
  mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
  const { GET } = await import("./route");
  const missingEnd = await GET(
    new Request("http://localhost/api/admin/arbeitnow-evaluation?windowStart=2026-12-01T00:00:00Z"),
  );
  expect(missingEnd.status).toBe(400);
  const badTimestamp = await GET(
    new Request(
      "http://localhost/api/admin/arbeitnow-evaluation?windowStart=bad&windowEnd=2026-12-29T00:00:00Z",
    ),
  );
  expect(badTimestamp.status).toBe(400);
  const reversed = await GET(
    new Request(
      "http://localhost/api/admin/arbeitnow-evaluation?windowStart=2026-12-29T00:00:00Z&windowEnd=2026-12-01T00:00:00Z",
    ),
  );
  expect(reversed.status).toBe(400);
  expect(mockDb.from).not.toHaveBeenCalled();
});

it("returns a frozen read-only report with two profiles and loaded window data", async () => {
  mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
  const { GET } = await import("./route");
  const response = await GET(new Request(WINDOW_URL));
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.ok).toBe(true);
  expect(body.data.reportVersion).toBe(1);
  expect(body.data.readOnly).toEqual({
    readOnly: true,
    databaseWrites: 0,
    connectorFetches: 0,
    liveGeminiCalls: 0,
  });
  expect(body.data.frozenWindow.windowStart).toBe("2026-12-01T00:00:00.000Z");
  expect(body.data.frozenWindow.windowEnd).toBe("2026-12-29T00:00:00.000Z");
  expect(body.data.source.atsType).toBe("arbeitnow");
  expect(body.data.profiles.map((profile: { label: string }) => profile.label)).toEqual([
    "germany_pilot_defaults",
    "defaults_no_search_profile",
  ]);
  expect(body.data.query).toMatchObject({
    table: "raw_jobs",
    atsType: "arbeitnow",
    pageSize: 1000,
    jobLimit: 5000,
    jobsLoaded: 11,
    truncated: false,
    comparison: { pageSize: 1000, limit: 5000, jobsLoaded: 2, truncated: false },
    cachedGemini: {
      table: "user_job_gemini_reviews",
      selectsPrivateUserFields: false,
      chunksQueried: 1,
      rowsLoaded: 0,
      conflictingJobs: 0,
    },
  });
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

function hasCall(method: string, predicate: (call: unknown[]) => boolean): boolean {
  return (queryCalls[method] ?? []).some((fn) =>
    fn.mock.calls.some((call: unknown[]) => predicate(call)),
  );
}

function assertQueryShape(): void {
  expect(queryCalls.eq?.[0]).toHaveBeenCalledWith("ats_type", "arbeitnow");
  expect(queryCalls.gte?.[0]).toHaveBeenCalledWith("fetched_at", "2026-12-01T00:00:00.000Z");
  expect(queryCalls.lte?.[0]).toHaveBeenCalledWith("fetched_at", "2026-12-29T00:00:00.000Z");
  expect(queryCalls.order?.[0]).toHaveBeenNthCalledWith(1, "fetched_at", { ascending: false });
  expect(queryCalls.order?.[0]).toHaveBeenNthCalledWith(2, "id", { ascending: true });
  expect(
    (queryCalls.range ?? []).some((fn) =>
      fn.mock.calls.some((call) => call[0] === 0 && call[1] === 999),
    ),
  ).toBe(true);
  expect(hasCall("or", (call) => call[0] === "ats_type.is.null,ats_type.neq.arbeitnow")).toBe(true);
  expect(hasCall("in", (call) => call[0] === "job_id" && Array.isArray(call[1]))).toBe(true);
  const expectedHash = hashPrompt(fixtureSettings.gemini_filter_prompt);
  expect(hasCall("eq", (call) => call[0] === "prompt_hash" && call[1] === expectedHash)).toBe(true);
}

function assertSelectOnlyAndRedacted(body: unknown): void {
  for (const selectCall of queryCalls.select ?? []) {
    const selected = String(selectCall.mock.calls[0]?.[0]);
    expect(selected).not.toContain("user_id");
    expect(selected).not.toContain("gemini_filter_prompt");
  }
  const writeCalls = ["update", "insert", "delete"].flatMap((method) => queryCalls[method] ?? []);
  expect(writeCalls.every((fn) => fn.mock.calls.length === 0)).toBe(true);
  expect(mockDb.rpc).not.toHaveBeenCalled();
  const serialized = JSON.stringify(body);
  expect(serialized).not.toContain("admin-id");
  expect(serialized).not.toContain("user_id");
  expect(serialized).not.toContain("Anonymized Arbeitnow fixture prompt");
  expect(serialized).not.toContain("expert_skills");
}

it("uses select-only queries, no writes, no RPC, and redacts private fields", async () => {
  mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
  const { GET } = await import("./route");
  const response = await GET(new Request(WINDOW_URL));
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(mockDb.from).toHaveBeenCalledWith("raw_jobs");
  expect(mockDb.from).toHaveBeenCalledWith("user_job_gemini_reviews");
  assertQueryShape();
  assertSelectOnlyAndRedacted(body);
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

it("feeds cached Gemini review rows into the profile pipeline without calling Gemini", async () => {
  mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
  const preGeminiIds = [
    "j-date-unknown",
    "j-provider-de",
    "j-title-de",
    "j-title-de-dup-internal",
    "j-body-uncertain-de",
    "j-broad-intern-de",
    "j-nonstudent-de",
    "j-unresolved-country",
    "j-window-start",
    "j-window-end",
  ];
  const promptHash = hashPrompt(fixtureSettings.gemini_filter_prompt);
  reviewRows = preGeminiIds.map((jobId) => ({
    job_id: jobId,
    gemini_pass: jobId !== "j-body-uncertain-de",
    gemini_reason: `cached:${jobId}`,
    prompt_hash: promptHash,
  }));
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
  const { GET } = await import("./route");
  const response = await GET(new Request(WINDOW_URL));
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.data.query.cachedGemini.rowsLoaded).toBe(10);
  const primary = body.data.profiles[0];
  const counts = Object.fromEntries(
    primary.stages.map((stage: { key: string; count: number | null }) => [stage.key, stage.count]),
  );
  expect(counts).toMatchObject({
    pre_gemini: 10,
    gemini_cached: 9,
    scored: 9,
    displayed: 8,
  });
  expect(primary.gemini).toMatchObject({
    evaluated: true,
    availableDecisionCount: 10,
    missingDecisionCount: 0,
    passedDecisionCount: 9,
  });
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

it("returns 500 when the read-only query fails", async () => {
  mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
  rawJobsError = { message: "raw jobs read failed" };
  const { GET } = await import("./route");
  const response = await GET(new Request(WINDOW_URL));
  expect(response.status).toBe(500);
  await expect(response.json()).resolves.toEqual({
    ok: false,
    error: "raw jobs read failed",
  });
});

it("defaults to the trailing 28-day frozen window when no window parameters are supplied", async () => {
  mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
  const { GET } = await import("./route");
  const response = await GET();
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.ok).toBe(true);
  const startMs = Date.parse(body.data.frozenWindow.windowStart);
  const endMs = Date.parse(body.data.frozenWindow.windowEnd);
  expect(endMs - startMs).toBe(28 * 86_400_000);
  expect(body.data.query.filters.fetchedAtGte).toBe(body.data.frozenWindow.windowStart);
  expect(body.data.query.filters.fetchedAtLte).toBe(body.data.frozenWindow.windowEnd);
});
