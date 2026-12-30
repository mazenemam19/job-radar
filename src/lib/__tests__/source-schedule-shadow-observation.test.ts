import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface MockFailure {
  table: string;
  mode: "error" | "throw";
}

const mockState = {
  inserts: [] as Array<{ table: string; payload: unknown }>,
  failInsert: null as MockFailure | null,
  failSelectTable: null as string | null,
  fromCalls: [] as string[],
};

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

function makeChain(table: string, data: unknown[] = []) {
  const resolve = () => {
    if (mockState.failSelectTable === table) {
      return Promise.resolve({ data: null, error: { message: `select failed for ${table}` } });
    }
    return Promise.resolve({ data, error: null });
  };
  const self: Record<string, unknown> = {};
  for (const method of [
    "select",
    "eq",
    "neq",
    "in",
    "order",
    "range",
    "limit",
    "gte",
    "lte",
    "single",
    "update",
    "upsert",
  ]) {
    self[method] = vi.fn().mockReturnValue(self);
  }
  self.insert = vi.fn((payload: unknown) => {
    mockState.inserts.push({ table, payload });
    if (mockState.failInsert?.table === table) {
      if (mockState.failInsert.mode === "throw") throw new Error("shadow insert threw");
      return Promise.resolve({ data: null, error: { message: "shadow table missing" } });
    }
    return Promise.resolve({ data: null, error: null });
  });
  self.then = (
    onfulfilled?: ((value: { data: unknown; error: unknown }) => unknown) | null,
    onrejected?: ((reason: unknown) => unknown) | null,
  ) => resolve().then(onfulfilled ?? undefined, onrejected ?? undefined);
  return self;
}

const mockDb = {
  from: vi.fn((table: string) => {
    mockState.fromCalls.push(table);
    return makeChain(table);
  }),
};

import { isSourceScheduleShadowEnabled } from "../source-schedule-shadow-flag";
import { recordSourceScheduleShadowObservation } from "../source-schedule-shadow-recorder";
import { NOW, shadowCompany } from "./source-schedule-fixtures";

const SHADOW_TABLE = "source_schedule_shadow_observations";

beforeEach(() => {
  vi.clearAllMocks();
  mockState.inserts.length = 0;
  mockState.failInsert = null;
  mockState.failSelectTable = null;
  mockState.fromCalls.length = 0;
  delete process.env.SOURCE_SCHEDULE_SHADOW_ENABLED;
});

afterEach(() => {
  delete process.env.SOURCE_SCHEDULE_SHADOW_ENABLED;
  vi.restoreAllMocks();
});

describe("shadow schedule observation recording", () => {
  it("controls observation through an independent env flag", () => {
    expect(isSourceScheduleShadowEnabled()).toBe(true);
    expect(isSourceScheduleShadowEnabled(undefined)).toBe(true);
    for (const value of ["0", "false", "off", "no", " OFF "]) {
      expect(isSourceScheduleShadowEnabled(value)).toBe(false);
    }
    expect(isSourceScheduleShadowEnabled("on")).toBe(true);
  });

  it("records the hypothetical selection and actual comparison without writing scheduler state", async () => {
    const companies = [
      shadowCompany("c1", { created_at: "2025-01-01T00:00:00.000Z" }),
      shadowCompany("c2", { created_at: "2025-01-02T00:00:00.000Z" }),
      shadowCompany("c3", { created_at: "2025-01-03T00:00:00.000Z" }),
    ];
    const result = await recordSourceScheduleShadowObservation({
      db: mockDb as never,
      runId: "run-shadow-1",
      observedAt: NOW,
      companies,
      actualSelectedTaskKeys: ["c1:global", "c2:global"],
    });
    expect(result).toMatchObject({
      enabled: true,
      recorded: true,
      reason: "recorded",
      error: null,
    });
    expect(result.selection?.shadow_only).toBe(true);
    expect(result.selection?.selected_task_keys).toEqual(["c1:global", "c2:global", "c3:global"]);
    expect(mockState.fromCalls).toEqual([
      "source_schedule_state",
      "source_fetch_attempts",
      SHADOW_TABLE,
    ]);
    expect(mockState.inserts).toHaveLength(1);
    const insert = mockState.inserts[0];
    expect(insert.table).toBe(SHADOW_TABLE);
    expect(insert.payload).toMatchObject({
      run_id: "run-shadow-1",
      observed_at: NOW,
      policy_version: "shadow-hybrid-v1",
      actual_selected_task_keys: ["c1:global", "c2:global"],
      hypothetical_selected_task_keys: ["c1:global", "c2:global", "c3:global"],
      hypothetical_core_task_keys: [],
      hypothetical_background_task_keys: ["c1:global", "c2:global", "c3:global"],
      core_deferred_count: 0,
      max_due_lateness_ms: 0,
      capacity_infeasible: false,
      due_core_count: 0,
      due_background_count: 3,
    });
    const snapshot = (insert.payload as { selection_snapshot: Record<string, unknown> })
      .selection_snapshot;
    expect(snapshot.actual_comparison).toMatchObject({
      actual_selected_task_keys: ["c1:global", "c2:global"],
      hypothetical_selected_task_keys: ["c1:global", "c2:global", "c3:global"],
      overlap_task_keys: ["c1:global", "c2:global"],
      actual_only_task_keys: [],
      hypothetical_only_task_keys: ["c3:global"],
      actual_preserved: true,
    });
    expect((snapshot.hypothetical as Record<string, unknown>).read_only).toBe(true);
    expect(mockState.inserts.some((entry) => entry.table === "source_schedule_state")).toBe(false);
  });

  it("skips all database access when disabled through env or explicit option", async () => {
    process.env.SOURCE_SCHEDULE_SHADOW_ENABLED = "false";
    const envDisabled = await recordSourceScheduleShadowObservation({
      db: mockDb as never,
      runId: "run-off",
      observedAt: NOW,
      companies: [shadowCompany("c1")],
      actualSelectedTaskKeys: ["c1:global"],
    });
    expect(envDisabled).toEqual({
      enabled: false,
      recorded: false,
      reason: "disabled",
      error: null,
      selection: null,
    });
    expect(mockState.fromCalls).toEqual([]);

    const optionDisabled = await recordSourceScheduleShadowObservation({
      db: mockDb as never,
      runId: "run-off-2",
      observedAt: NOW,
      companies: [shadowCompany("c1")],
      actualSelectedTaskKeys: ["c1:global"],
      enabled: false,
    });
    expect(optionDisabled.reason).toBe("disabled");
    expect(mockState.fromCalls).toEqual([]);
  });

  it("isolates insert errors, throws and load errors without throwing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockState.failInsert = { table: SHADOW_TABLE, mode: "error" };
    const insertError = await recordSourceScheduleShadowObservation({
      db: mockDb as never,
      runId: "run-error",
      observedAt: NOW,
      companies: [shadowCompany("c1")],
      actualSelectedTaskKeys: ["c1:global"],
    });
    expect(insertError).toMatchObject({
      enabled: true,
      recorded: false,
      reason: "error",
      error: "shadow table missing",
    });
    expect(insertError.selection).not.toBeNull();

    mockState.failInsert = { table: SHADOW_TABLE, mode: "throw" };
    const insertThrow = await recordSourceScheduleShadowObservation({
      db: mockDb as never,
      runId: "run-throw",
      observedAt: NOW,
      companies: [shadowCompany("c1")],
      actualSelectedTaskKeys: ["c1:global"],
    });
    expect(insertThrow).toMatchObject({
      recorded: false,
      reason: "error",
      error: "shadow insert threw",
    });

    mockState.failInsert = null;
    mockState.failSelectTable = "source_schedule_state";
    const loadError = await recordSourceScheduleShadowObservation({
      db: mockDb as never,
      runId: "run-load-error",
      observedAt: NOW,
      companies: [shadowCompany("c1")],
      actualSelectedTaskKeys: ["c1:global"],
    });
    expect(loadError).toMatchObject({
      recorded: false,
      reason: "error",
    });
    expect(errorSpy).toHaveBeenCalledWith(
      "[source-schedule-shadow] observation failed:",
      "Failed to load source_schedule_state: select failed for source_schedule_state",
    );
  });
});
