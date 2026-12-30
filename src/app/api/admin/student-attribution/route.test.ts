import { beforeEach, describe, expect, it, vi } from "vitest";
import cohort41Json from "@/lib/__tests__/fixtures/student-attribution/cohort-41.json";
import profileFixture from "@/lib/__tests__/fixtures/student-attribution/profile-settings.json";

const mockRequireAdmin = vi.fn();
const mockGetDefaultSettings = vi.fn();
const mockSelect = vi.fn();
const mockIn = vi.fn();
const mockOrder = vi.fn();
const mockLimit = vi.fn();
const mockOr = vi.fn();
const mockUpdate = vi.fn();
const mockInsert = vi.fn();
const mockDelete = vi.fn();
const mockRpc = vi.fn();

const queryResult = { data: cohort41Json, error: null };

const queryChain = {
  select: mockSelect,
  in: mockIn,
  order: mockOrder,
  limit: mockLimit,
  or: mockOr,
  update: mockUpdate,
  insert: mockInsert,
  delete: mockDelete,
  then: (resolve: (value: typeof queryResult) => unknown) => resolve(queryResult),
};

const mockAdminDb = {
  from: vi.fn(() => queryChain),
  rpc: mockRpc,
};

vi.mock("@/lib/auth", () => ({ requireAdmin: mockRequireAdmin }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mockAdminDb }));
vi.mock("@/lib/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/settings")>();
  return { ...actual, getDefaultSettings: mockGetDefaultSettings };
});

describe("/api/admin/student-attribution read-only report", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAdmin.mockResolvedValue(null);
    mockGetDefaultSettings.mockResolvedValue(profileFixture.settings);
    mockSelect.mockReturnValue(queryChain);
    mockIn.mockReturnValue(queryChain);
    mockOrder.mockReturnValue(queryChain);
    mockLimit.mockReturnValue(queryChain);
    mockOr.mockReturnValue(queryChain);
  });

  it("rejects non-admin requests without reading the database", async () => {
    const { GET } = await import("./route");
    const response = await GET();

    expect(response.status).toBe(403);
    expect(mockAdminDb.from).not.toHaveBeenCalled();
    expect(mockGetDefaultSettings).not.toHaveBeenCalled();
  });

  it("returns the report through read-only selects only", async () => {
    mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled"));
    const { GET } = await import("./route");
    const response = await GET();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.data.stages).toHaveLength(7);
    expect(body.data.attribution.workingStudentTaggedCohort.total).toBe(41);
    expect(mockAdminDb.from).toHaveBeenCalledWith("raw_jobs");
    expect(mockSelect).toHaveBeenCalledTimes(1);
    expect(mockRequireAdmin).toHaveBeenCalledTimes(1);
    expect(mockIn).toHaveBeenCalledWith("mode", ["local", "global"]);
    expect(mockOr).toHaveBeenCalledTimes(1);
    expect(mockOr.mock.calls[0][0]).toContain("date_unknown.eq.true,fetched_at.gte.");
    expect(mockOr.mock.calls[0][0]).toContain("posted_at.is.null,fetched_at.gte.");
    expect(mockOrder).toHaveBeenCalledWith("fetched_at", { ascending: false });
    expect(mockLimit).toHaveBeenCalledWith(2001);
    expect(body.data.profile.label).toBe("germany_pilot_defaults");
    expect(body.data.attribution.workingStudentConfidentCohort.total).toBe(41);
    expect(body.data.evidenceProvenance.studentConfidenceEvidence).toBe(
      "employment-evidence.classifyStoredEmploymentEvidence",
    );
    expect(body.data.stages[0].breakdowns.byWorkingStudentEvidence.title_or_heading_confirmed).toBe(
      41,
    );
    expect(body.data.query).toEqual({ jobLimit: 2000, truncated: false });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toContain("gemini_filter_prompt");
    expect(JSON.stringify(body)).not.toContain("expert_skills");
    expect(JSON.stringify(body)).not.toContain("admin-id");

    fetchSpy.mockRestore();
  });

  it("returns 500 when the read-only query fails", async () => {
    mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
    const originalThen = queryChain.then;
    const originalError = queryResult.error;
    queryResult.error = { message: "boom" } as never;
    mockLimit.mockReturnValue({
      ...queryChain,
      then: (resolve: (v: unknown) => unknown) =>
        resolve({ data: null, error: { message: "boom" } }),
    });
    const { GET } = await import("./route");
    const response = await GET();
    queryResult.error = originalError;
    queryChain.then = originalThen;
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({ ok: false, error: "boom" });
  });

  it("returns an empty report without reading the database when no pipeline is enabled", async () => {
    mockRequireAdmin.mockResolvedValue({ id: "admin-id" });
    mockGetDefaultSettings.mockResolvedValue({
      ...profileFixture.settings,
      pipeline_local: false,
      pipeline_global: false,
    });
    const { GET } = await import("./route");
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(mockAdminDb.from).not.toHaveBeenCalled();
    expect(body.data.query).toEqual({ jobLimit: 2000, truncated: false });
  });
});
