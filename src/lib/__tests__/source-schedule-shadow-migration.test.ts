import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function readRepoFile(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

const migrationPath = "supabase/migrations/20261230160000_source_schedule_shadow_observations.sql";

describe("source_schedule_shadow_observations migration", () => {
  const sql = readRepoFile(migrationPath);
  const databaseTypes = readRepoFile("src/lib/database.types.ts");
  const sqlWithoutComments = sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  it("creates an additive standalone observation table keyed by run_id", () => {
    expect(sqlWithoutComments).toMatch(
      /create table if not exists public\.source_schedule_shadow_observations/i,
    );
    expect(sqlWithoutComments).toMatch(/run_id text not null primary key/i);
    for (const column of [
      "observed_at",
      "policy_version",
      "actual_selected_task_keys",
      "hypothetical_selected_task_keys",
      "hypothetical_core_task_keys",
      "hypothetical_background_task_keys",
      "core_deferred_count",
      "max_due_lateness_ms",
      "capacity_infeasible",
      "due_core_count",
      "due_background_count",
      "selection_snapshot",
      "created_at",
    ]) {
      expect(sqlWithoutComments).toContain(column);
    }
    expect(sqlWithoutComments).toMatch(/core_deferred_count >= 0/i);
    expect(sqlWithoutComments).toMatch(/max_due_lateness_ms >= 0/i);
  });

  it("is idempotent, service-role only, RLS-enabled with no policies and documents disable/rollback", () => {
    expect(sqlWithoutComments).toMatch(
      /create index if not exists source_schedule_shadow_observations_observed_at_idx/i,
    );
    expect(sqlWithoutComments).toMatch(
      /alter table public\.source_schedule_shadow_observations enable row level security/i,
    );
    expect(sqlWithoutComments).not.toMatch(/create policy/i);
    expect(sqlWithoutComments).toMatch(
      /revoke all on table public\.source_schedule_shadow_observations from public, anon, authenticated/i,
    );
    expect(sqlWithoutComments).toMatch(
      /grant select, insert, update, delete on table public\.source_schedule_shadow_observations to service_role/i,
    );
    expect(sqlWithoutComments).not.toMatch(
      /alter table public\.(?!source_schedule_shadow_observations)/i,
    );
    expect(sqlWithoutComments).not.toMatch(/\binsert into\b|\bupdate public\.|\bdelete from\b/i);
    expect(sql).toMatch(/SOURCE_SCHEDULE_SHADOW_ENABLED=false\/0\/off\/no/i);
    expect(sql).toMatch(
      /Rollback:\s+drop table if exists public\.source_schedule_shadow_observations/i,
    );
  });

  it("keeps a minimal Database type entry for the additive table", () => {
    expect(databaseTypes).toContain("source_schedule_shadow_observations: {");
    expect(databaseTypes).toMatch(/run_id: string;/);
    expect(databaseTypes).toMatch(/observed_at: string;/);
    expect(databaseTypes).toMatch(/core_deferred_count: number;/);
    expect(databaseTypes).toMatch(/max_due_lateness_ms: number;/);
    expect(databaseTypes).toMatch(/capacity_infeasible: boolean;/);
    expect(databaseTypes).toMatch(/selection_snapshot: NonNullable<Json>;/);
  });
});
