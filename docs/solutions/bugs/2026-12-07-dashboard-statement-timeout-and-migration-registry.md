---
date: 2026-12-07
category: bugs
tags: [postgres, statement-timeout, rpc, dashboard, supabase-cli, migrations, registry, db-push]
files:
  [
    supabase/migrations/20261207000000_profile_query_statement_budget.sql,
    src/lib/raw-jobs-query.ts,
    src/lib/dashboard-route.ts,
    supabase/manual-migrations/README.md,
  ]
---

# Dashboard rebuilds 500'd at the 2,000-row cap — and the migration registry was empty

## Symptoms

`/api/dashboard?rebuild=1` intermittently returned:

```json
{
  "ok": false,
  "code": "dashboard:GET:fetchFilteredRawJobs",
  "error": "fetchFilteredRawJobs failed: canceling statement due to statement timeout"
}
```

The same request parameters flipped between success and timeout run to run. Any profile whose SQL-filtered pool reached the 2,000-row cap was at risk: wide or empty location preferences, wide age windows, fresh users with near-default profiles. Location-constrained profiles (e.g. the Germany pilot: 651 rows after the location stage) completed in seconds and masked the problem.

## Evidence (production, direct service-role RPC probes)

The cost was not driven by the age window but by whether the pool hit the `p_limit = 2000` cap:

| Window     | Rows after date stage | Result             |
| ---------- | --------------------- | ------------------ |
| 1 day      | 4                     | 214–250 ms, OK     |
| 3 days     | 3,143 → capped        | ~10.2 s, OK        |
| 7 days     | 4,675 → capped        | flip-flop 57014/OK |
| 30 days    | 9,345 → capped        | flip-flop 57014/OK |
| 3,650 days | 22,162 → capped       | flip-flop 57014/OK |

Timing scaled super-linearly with `p_limit` at a fixed window: 500 rows → 1.7 s (4.7 MB response), 1,000 → 3.9 s (11.1 MB), 2,000 → 12.6 s (20.7 MB). Descriptions averaged 6.6 KB (p95 12.3 KB).

## Root cause

The RPC's final stage serializes the capped pool: `jsonb_agg(to_jsonb(job))` over up to 2,000 full `raw_jobs` rows — ~20 MB of jsonb with super-linear aggregation cost — putting the statement at ~10–13 s, exactly at the project-level statement-timeout boundary. Outcome depended on cache warmth and concurrent activity. Everything upstream was already index-friendly (sargable date union from `20261108160000`, predicate-only intermediate CTEs); `raw_jobs` has 27 columns and the `RawJob` contract consumes all of them, so serialization width was not waste.

## Fix

The workload is bounded by `p_limit` — it does not grow with table size — so the bound was made explicit: `create or replace function … set statement_timeout = '30s'` (migration `20261207000000`). The application layer keeps its own 50 s request deadline; worst case the SQL stage takes ~30 s and the remaining Gemini budget is clamped/deferred by the existing pacing logic. Post-fix sweep: 10/10 OK (worst 22.5 s) where the pre-fix sweep timed out 5/10.

Rejected alternatives: lowering `p_limit` (changes candidate recall — a product decision), truncating descriptions in SQL (the JS text gates match on full text), per-row hand-built JSON (uncertain effect on the super-linear aggregation cost).

## The discovery that came with it: an empty migration registry

Applying the fix surfaced a second problem: `supabase db push` wanted to apply **21 migrations** — the production project had no `supabase_migrations.schema_migrations` registry at all (migrations had been hand-applied in the SQL editor historically). A bulk push would have re-run the non-idempotent backfill/repair migrations (`20261108170000`–`20261108193000`).

Resolution: verify every legacy migration's live effect first (22/22 checks: added columns, indexes, functions, the pipeline constraint, anchor source rows, backfill populations), then create the registry and backfill all 21 versions. `db push` then reported "Remote database is up to date", and every migration since has been applied through the CLI. `supabase/manual-migrations/` remains the only hand-executed path (destructive one-offs, per its README).

## Lessons

- A bounded workload deserves a declared bound: `SET statement_timeout` on the function turns a flip-flopping 57014 into a deterministic budget, and the cost model (`p_limit` scaling, not window size) is what made 30 s the right number.
- Tooling consent gates are load-bearing: the `db push` plan itself — 21 unapplied
  migrations — is what caught the registry drift before a bulk re-apply could corrupt
  production data.
- Keep the registry in sync as part of the change process — an empty registry makes every historical migration look unapplied.
