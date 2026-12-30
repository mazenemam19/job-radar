import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const accessedTables: string[] = [];
const mockDb = {
  from: vi.fn((table: string) => {
    accessedTables.push(table);
    if (table === "source_schedule_state") {
      throw new Error("production selector must never touch source_schedule_state");
    }
    if (table === "app_config") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: {
                dispatch_cursor: { companyId: "b", createdAt: "2025-01-02T00:00:00Z" },
              },
              error: null,
            }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      };
    }
    throw new Error(`unexpected table access: ${table}`);
  }),
  rpc: vi.fn(),
};

vi.mock("../supabase/admin", () => ({
  createAdminClient: () => mockDb,
}));

vi.mock("../ats-bridge", () => ({
  fetchCompany: vi.fn(),
}));

import { fetchCompany } from "../ats-bridge";
import type { ATSCompanyRow } from "../types";

function makeCompanyRow(overrides: Partial<ATSCompanyRow> = {}): ATSCompanyRow {
  return {
    id: "comp-1",
    name: "Test Corp",
    ats: "greenhouse",
    slug: "testcorp",
    country: "DE",
    country_flag: "DE",
    city: "Berlin",
    pipeline_local: true,
    pipeline_global: true,
    is_active: true,
    is_featured: false,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeRows(): ATSCompanyRow[] {
  return [
    makeCompanyRow({ id: "a", created_at: "2025-01-01T00:00:00Z" }),
    makeCompanyRow({ id: "b", created_at: "2025-01-02T00:00:00Z" }),
    makeCompanyRow({ id: "c", created_at: "2025-01-03T00:00:00Z" }),
  ];
}

function selectorSourceFiles(): string[] {
  const root = process.cwd();
  const cronDir = path.join(root, "src", "lib", "cron");
  const cronFiles = readdirSync(cronDir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => path.join("src", "lib", "cron", name));
  return [...cronFiles, "src/lib/runner.ts", "src/lib/ats-bridge.ts", "src/app/api/cron/route.ts"];
}

function productionSourceFiles(dir = path.join(process.cwd(), "src")): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...productionSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      files.push(path.relative(process.cwd(), fullPath).split(path.sep).join("/"));
    }
  }
  return files;
}

function isReportModulePath(relativePath: string): boolean {
  return (
    relativePath.startsWith("src/lib/source-baseline-") ||
    relativePath === "src/lib/source-schedule-shadow-store.ts" ||
    relativePath === "src/scripts/source-baseline-report.ts" ||
    relativePath === "src/scripts/source-schedule-shadow-report.ts" ||
    relativePath === "src/lib/database.types.ts"
  );
}

describe("source_schedule_state is never read by production task selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    accessedTables.length = 0;
  });

  it("static guarantee: only baseline report modules reference the table and selectors never import them", () => {
    const files = productionSourceFiles();
    expect(files.length).toBeGreaterThan(50);
    for (const relativePath of files) {
      if (isReportModulePath(relativePath)) continue;
      const source = readFileSync(path.join(process.cwd(), relativePath), "utf8");
      expect(source, relativePath).not.toContain("source_schedule_state");
    }
    for (const relativePath of selectorSourceFiles()) {
      const source = readFileSync(path.join(process.cwd(), relativePath), "utf8");
      expect(source, relativePath).not.toContain("source-baseline-");
      if (relativePath !== "src/lib/runner.ts") {
        expect(source, relativePath).not.toContain("source-schedule-");
      }
    }
  });

  it("buildScheduledTasks and sortAndRotateTasks keep catalog order/cursor rotation without DB access", async () => {
    const {
      buildScheduledTasks,
      loadDispatchCursorFromDB,
      recordDispatchCursor,
      sortAndRotateTasks,
    } = await import("../cron/dispatch-cursor");

    await loadDispatchCursorFromDB();
    expect(accessedTables).toEqual(["app_config"]);
    const tablesAfterCursorLoad = [...accessedTables];

    const rows = makeRows();
    const tasks = buildScheduledTasks(rows);
    expect(tasks.map((task) => `${task.row.id}:${task.mode}`)).toEqual([
      "a:local",
      "a:global",
      "b:local",
      "b:global",
      "c:local",
      "c:global",
    ]);

    const ordered = sortAndRotateTasks(tasks);
    expect(ordered.map((task) => `${task.row.id}:${task.mode}`)).toEqual([
      "c:local",
      "c:global",
      "a:local",
      "a:global",
      "b:local",
      "b:global",
    ]);
    expect(accessedTables).toEqual(tablesAfterCursorLoad);
    expect(accessedTables).not.toContain("source_schedule_state");

    recordDispatchCursor(ordered, new Set(["c:local", "c:global"]));
    expect(sortAndRotateTasks(tasks).map((task) => `${task.row.id}:${task.mode}`)).toEqual([
      "a:local",
      "a:global",
      "b:local",
      "b:global",
      "c:local",
      "c:global",
    ]);
    expect(accessedTables).toEqual(tablesAfterCursorLoad);
  });

  it("fetchAllCompanyJobs selects the current bounded rotating batch without touching the table", async () => {
    const dispatched: string[] = [];
    vi.mocked(fetchCompany).mockImplementation(async (row, mode) => {
      dispatched.push(`${row.id}:${mode}`);
      return { company: row.name, mode, jobs: [], error: null };
    });
    const { fetchAllCompanyJobs } = await import("../cron/fetch-jobs");
    const rows = makeRows();

    await fetchAllCompanyJobs(rows, Date.now() + 60_000, Date.now() + 120_000, 2);

    expect(dispatched).toEqual(["a:local", "a:global"]);
    expect(mockDb.from).not.toHaveBeenCalled();
    expect(accessedTables).not.toContain("source_schedule_state");
    expect(mockDb.rpc).not.toHaveBeenCalled();
  });
});
