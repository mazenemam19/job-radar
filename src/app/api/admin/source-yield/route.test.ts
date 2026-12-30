import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireAdmin = vi.fn();
const mockDb = { from: vi.fn(), rpc: vi.fn() };
const queryCalls: Record<string, ReturnType<typeof vi.fn>[]> = {};

vi.mock("@/lib/auth", () => ({ requireAdmin: mockRequireAdmin }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mockDb }));

function makeChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  const methods = [
    "select",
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
    if (method === "in") fn.mockReturnValue(Promise.resolve(result));
    else fn.mockReturnValue(chain);
    (queryCalls[method] ??= []).push(fn);
    chain[method] = fn;
  }
  chain.then = (
    onfulfilled?: ((value: { data: unknown; error: unknown }) => unknown) | null,
    onrejected?: ((reason: unknown) => unknown) | null,
  ) => Promise.resolve(result).then(onfulfilled ?? undefined, onrejected ?? undefined);
  return chain;
}

function attemptRow() {
  const now = Date.now();
  return {
    run_id: "run-1",
    trigger: "manual",
    company_id: "a",
    company_name: "Company A",
    ats_type: "greenhouse",
    slug: "a",
    mode: "global",
    state: "succeeded",
    selected_at: new Date(now - 86_400_000).toISOString(),
    started_at: new Date(now - 86_400_000).toISOString(),
    completed_at: new Date(now - 86_400_000 + 100).toISOString(),
    duration_ms: 100,
    error_class: null,
    error_message: null,
    cooldown_blocked: false,
    budget_exceeded: false,
    provider_raw_count: 1,
    normalized_count: 1,
    valid_empty_count: 0,
    request_attempts: 2,
    initial_request_count: 1,
    retry_count: 1,
    retry_after_429_count: 1,
    list_request_count: 2,
    page_request_count: 0,
    detail_request_count: 0,
    cache_hit_detail_count: 0,
    request_duration_ms: 50,
    status_class_counts: { "2xx": 1, "429": 1 },
    persisted_count: 1,
    upsert_failure_count: 0,
    lineage_enabled: true,
    new_count: 1,
    changed_count: 0,
    unchanged_count: 0,
    new_de_count: 1,
    new_student_count: 1,
    new_de_student_count: 1,
    partial_persist: false,
    new_job_ids: ["job-1"],
    unpersisted_job_ids: [],
    created_at: new Date(now - 86_400_000).toISOString(),
  };
}

describe("/api/admin/source-yield read-only report", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(queryCalls)) delete queryCalls[key];
    mockRequireAdmin.mockResolvedValue(null);
    const now = Date.now();
    mockDb.from.mockImplementation((table: string) => {
      if (table === "source_fetch_attempts") {
        return makeChain({ data: [attemptRow()], error: null });
      }
      if (table === "raw_jobs") {
        return makeChain({
          data: [
            {
              id: "job-1",
              posted_at: new Date(now - 2 * 86_400_000).toISOString(),
              first_seen_at: new Date(now - 86_400_000).toISOString(),
              date_unknown: false,
            },
          ],
          error: null,
        });
      }
      return makeChain({ data: [], error: null });
    });
  });

  it("rejects non-admin requests without reading the database or fetching", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
    const { GET } = await import("./route");

    const response = await GET();

    expect(response.status).toBe(403);
    expect(mockDb.from).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("returns a frozen read-only report using selects only and no ATS requests", async () => {
    mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
    const { GET } = await import("./route");

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.readOnly).toBe(true);
    expect(body.data.reportVersion).toBe(1);
    expect(body.data.tasks).toHaveLength(1);
    expect(body.data.tasks[0]).toMatchObject({
      companyId: "a",
      mode: "global",
      attemptCount: 1,
    });
    expect(body.data.tasks[0].providerPostedToFirstSeenLatency.sampleCount).toBe(1);
    expect(body.data.tasks[0].providerPostedToFirstSeenLatency.medianMs).toBe(86_400_000);
    expect(body.data.query).toEqual({ pageSize: 1000, attemptsLoaded: 1, truncated: false });
    expect(mockDb.from).toHaveBeenCalledWith("source_fetch_attempts");
    expect(mockDb.from).toHaveBeenCalledWith("raw_jobs");
    expect(queryCalls.gte[0]).toHaveBeenCalledWith("selected_at", expect.any(String));
    expect(queryCalls.lte[0]).toHaveBeenCalledWith("selected_at", expect.any(String));
    expect(queryCalls.order[0]).toHaveBeenNthCalledWith(1, "selected_at", { ascending: false });
    expect(queryCalls.order[0]).toHaveBeenNthCalledWith(2, "run_id", { ascending: true });
    expect(queryCalls.order[0]).toHaveBeenNthCalledWith(3, "company_id", { ascending: true });
    expect(queryCalls.order[0]).toHaveBeenNthCalledWith(4, "mode", { ascending: true });
    expect(queryCalls.range[0]).toHaveBeenCalledWith(0, 999);
    expect(queryCalls.in[1]).toHaveBeenCalledWith("id", ["job-1"]);
    for (const method of ["update", "insert", "delete"]) {
      expect(queryCalls[method]?.every((fn) => fn.mock.calls.length === 0)).toBe(true);
    }
    expect(mockDb.rpc).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toContain("admin-id");
    fetchSpy.mockRestore();
  });

  it("returns 500 when the attempt query fails", async () => {
    mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
    mockDb.from.mockImplementation(() =>
      makeChain({ data: null, error: { message: "attempt read failed" } }),
    );
    const { GET } = await import("./route");

    const response = await GET();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "attempt read failed" });
  });
});
