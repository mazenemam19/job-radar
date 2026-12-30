import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function readRepoFile(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

const migrationPath =
  "supabase/migrations/20261230150000_source_schedule_state.sql";

describe("source_schedule_state migration", () => {
  const sql = readRepoFile(migrationPath);
  const databaseTypes = readRepoFile("src/lib/database.types.ts");
  const sqlWithoutComments = sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

  it("creates an additive standalone table keyed by company_id and mode with future scheduler fields", () => {
    expect(sqlWithoutComments).toMatch(
      /create table if not exists public\.source_schedule_state/i,
    );
    expect(sqlWithoutComments).toMatch(/primary key \(company_id, mode\)/i);
    expect(sqlWithoutComments).toMatch(/mode text not null check \(mode in \('local', 'global'\)\)/i);
    for (const column of [
      "next_eligible_at",
      "due_class",
      "manual_override_kind",
      "manual_override_until",
      "manual_override_reason",
      "manual_override_set_at",
      "last_selected_at",
      "last_started_at",
      "last_completed_at",
      "last_success_at",
      "transient_failure_count",
      "hard_failure_count",
      "low_relevance_count",
      "review_state",
      "fairness_cycle_key",
      "schedule_score",
      "schedule_score_explanation",
      "policy_version",
      "cadence_class",
      "priority_class",
      "paused_until",
      "created_at",
      "updated_at",
    ]) {
      expect(sqlWithoutComments).toContain(column);
    }
    expect(sqlWithoutComments).toMatch(/transient_failure_count >= 0/i);
    expect(sqlWithoutComments).toMatch(/hard_failure_count >= 0/i);
    expect(sqlWithoutComments).toMatch(/low_relevance_count >= 0/i);
  });

  it("documents that C3 never consults the table for selection and how rollback works", () => {
    const uncommented = sql.replace(/--/g, " ");
    expect(uncommented).toMatch(/C3 never consults this table for real\s+selection or ingestion/i);
    expect(uncommented).toMatch(/Rollback:\s+drop table if exists public\.source_schedule_state/i);
  });

  it("is idempotent, service-role only, RLS-enabled with no policies, and does not alter existing tables", () => {
    expect(sqlWithoutComments).toMatch(/create index if not exists source_schedule_state_due_idx/i);
    expect(sqlWithoutComments).toMatch(
      /create index if not exists source_schedule_state_review_state_idx/i,
    );
    expect(sqlWithoutComments).toMatch(
      /alter table public\.source_schedule_state enable row level security/i,
    );
    expect(sqlWithoutComments).not.toMatch(/create policy/i);
    expect(sqlWithoutComments).toMatch(
      /revoke all on table public\.source_schedule_state from public, anon, authenticated/i,
    );
    expect(sqlWithoutComments).toMatch(
      /grant select, insert, update on table public\.source_schedule_state to service_role/i,
    );
    expect(sqlWithoutComments).not.toMatch(/alter table public\.(?!source_schedule_state)/i);
    expect(sqlWithoutComments).not.toMatch(/\binsert into\b|\bupdate public\.|\bdelete from\b/i);
  });

  it("keeps a minimal Database type entry for the additive table", () => {
    expect(databaseTypes).toContain("source_schedule_state: {");
    expect(databaseTypes).toMatch(/company_id: string;/);
    expect(databaseTypes).toMatch(/next_eligible_at: string \| null;/);
    expect(databaseTypes).toMatch(/review_state: string;/);
    expect(databaseTypes).toMatch(/fairness_cycle_key: string \| null;/);
    expect(databaseTypes).toMatch(/schedule_score_explanation: NonNullable<Json>;/);
  });
});
