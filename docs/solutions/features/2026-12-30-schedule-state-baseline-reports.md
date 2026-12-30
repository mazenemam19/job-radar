---
date: 2026-12-30
category: features
tags: [scheduler, source_schedule_state, baseline, report, rotation, cursor, postgres]
files:
  [
    supabase/migrations/20261230150000_source_schedule_state.sql,
    supabase/migrations/20261230155000_source_schedule_state_hardening.sql,
    src/lib/database.types.ts,
    src/lib/source-baseline-report-types.ts,
    src/lib/source-baseline-report-output-types.ts,
    src/lib/source-baseline-report.ts,
    src/lib/source-baseline-report-loader.ts,
    src/lib/source-baseline-report-cli.ts,
    src/lib/source-baseline-window.ts,
    src/lib/source-baseline-attempts.ts,
    src/lib/source-baseline-new-jobs.ts,
    src/lib/source-baseline-source-metrics.ts,
    src/lib/source-baseline-cohorts.ts,
    src/lib/source-baseline-rotation.ts,
    src/lib/source-baseline-rotation-start.ts,
    src/lib/source-baseline-insights.ts,
    src/scripts/source-baseline-report.ts,
    src/lib/__tests__/schedule-state-selector-never-reads.test.ts,
    src/lib/__tests__/source-schedule-state-migration.test.ts,
    src/lib/__tests__/source-baseline-report-core.test.ts,
    src/lib/__tests__/source-baseline-report-frozen.test.ts,
    src/lib/__tests__/source-baseline-report-loader.test.ts,
    src/lib/__tests__/source-baseline-report-structure.test.ts,
    src/lib/__tests__/source-baseline-report-cli.test.ts,
    src/lib/__tests__/source-baseline-report-duplicates.test.ts,
    src/lib/__tests__/source-baseline-rotation.test.ts,
    src/lib/__tests__/source-baseline-fixtures-base.ts,
    src/lib/__tests__/source-baseline-fixtures-attempts.ts,
  ]
---

# C3 source schedule state and frozen baseline reports

## Problem

Scheduler work H needs durable per-source schedule state and a trustworthy
baseline of post-lineage source behavior before any scheduling policy can be
evaluated. C3 must prepare that state and reporting without changing selection,
ingestion, cursor rotation, upsert, cache, email, or dashboard behavior, and
without counting the historical 33-run snapshot as new yield: its 47,375 fetched
rows were repeated response stock, not discovery yield. The approved evidence
gate requires at least 14 days and four complete cursor rotations of reconciled
post-lineage data.

## Schema

Migration `20261230150000_source_schedule_state.sql` adds an additive standalone
`public.source_schedule_state` keyed `(company_id, mode)`:

- schedule state: `next_eligible_at`, `due_class`
  (`due`/`not_due`/`deferred`/`paused`/`manual_override`/`unknown`);
- manual overrides: `manual_override_kind`
  (`force_due`/`defer`/`pause`/`clear`), `manual_override_until`,
  `manual_override_reason`, `manual_override_set_at`;
- lifecycle timestamps: `last_selected_at`, `last_started_at`,
  `last_completed_at`, `last_success_at`;
- independent failure/relevance counters: nonnegative
  `transient_failure_count`, `hard_failure_count`, `low_relevance_count`;
- review state: `review_state`
  (`unreviewed`/`watch`/`needs_review`/`reviewed`) and `review_updated_at`;
- fairness/explanation: `fairness_cycle_key`, `schedule_score`,
  `schedule_score_explanation` (jsonb);
- future policy fields: `policy_version` (default `v1`), `cadence_class`,
  `priority_class`, `paused_until`;
- `created_at`/`updated_at` plus indexes on `(due_class, next_eligible_at)` and
  `review_state`.

RLS is enabled with no policies; privileges are revoked from `public`, `anon`,
and `authenticated`, and `service_role` receives `select`/`insert`/`update`.
Migration `20261230155000_source_schedule_state_hardening.sql` adds the
`touch_source_schedule_state_updated_at()` trigger function (revoked from public
roles, granted to `service_role`), a before-update trigger that sets
`updated_at = now()`, and an explicit `service_role` delete grant. Both headers
document rollback: the table is standalone and drops with
`drop table if exists public.source_schedule_state`; the hardening trigger,
function, and delete grant can be removed independently.

## C3 never reads the table

`dispatch-cursor.ts`, `fetch-jobs.ts`, `runner.ts`, `ats-bridge.ts`, and the cron
route keep their existing behavior. `schedule-state-selector-never-reads.test.ts`
enforces the boundary two ways:

- **Static scan:** walks every non-test `src` TypeScript file and allows
  `source_schedule_state` references only in `src/lib/source-baseline-*`,
  `src/scripts/source-baseline-report.ts`, and `src/lib/database.types.ts`;
  selector files (all `src/lib/cron/*.ts`, `runner.ts`, `ats-bridge.ts`, and
  `/api/cron/route.ts`) must not import `source-baseline-*`.
- **Runtime guards:** a mocked DB throws if `source_schedule_state` is touched.
  `loadDispatchCursorFromDB` accesses only `app_config`;
  `buildScheduledTasks`/`sortAndRotateTasks`/`recordDispatchCursor` preserve
  catalog order and cursor rotation with zero DB access; `fetchAllCompanyJobs`
  dispatches the bounded rotating batch without DB or RPC calls.

## Frozen baseline report

Pure modules `source-baseline-*.ts` are driven by the read-only CLI
`src/scripts/source-baseline-report.ts` (`generateSourceBaselineReport` in
`source-baseline-report-loader.ts`). The CLI requires `--window-start` and
`--window-end` with an explicit UTC zone (`Z` or numeric offset), normalizes to
UTC ISO, requires start < end, supports `--dry-run` (prints the frozen
window/query plan without querying or writing files) and `--output` (writes the
exact JSON while stdout also prints it), and rejects unknown/missing arguments.
The loader only selects from `source_fetch_attempts` (windowed by
`selected_at`, deterministic `selected_at, run_id, company_id, mode` order,
1,000-row pages), referenced `raw_jobs` posting facts (`.in` chunks of 150), and
the current `ats_companies` catalog (1,000-row pages ordered `created_at, id`).

### Frozen metadata and reproducibility

The report embeds `reportVersion`, `outputVersion`, `readOnly: true`, the frozen
UTC window, exact query metadata with literal SQL for all three selects,
definitions for legacy exclusion/rotation/facets/historical context, and
`snapshot`:

- `inputsDigest` — `sha256:` over in-window attempts, posting facts referenced
  by unique `new_job_ids`, and a canonicalized catalog snapshot;
- `immutableFields` (`source_fetch_attempts.*`, `raw_jobs.first_seen_at`,
  `raw_jobs.first_seen_basis`) versus `mutableFields` (`title`, `description`,
  `posted_at`, `country_code`, `employment_types`, current catalog snapshot);
- a reproducibility note telling readers to compare `inputsDigest` between runs
  to detect live-input drift.

`generatedAt` defaults to `window.end` and the CLI never injects wall-clock
`now`, so later ingestion and clock drift do not change a saved report (an extra
out-of-window attempt is filtered out; compared reports stay byte-identical).

### Metrics and legacy exclusion

- **Attempts/requests/persistence:** totals by state/mode, request counts
  (attempts, initial/retry/retry-after-429, list/page/detail/cache-hit, duration,
  provider raw/normalized/persisted/upsert failures, changed/unchanged), and
  reconciliation deltas (`request_attempts - (initial+retry)`, kind parity,
  normalized-persisted-upsert failures, lineage-enabled outcome reconciliation,
  unpersisted-id parity, partial persist counts).
- **Confirmed new facets:** a `new_job_ids` reference counts new only when its
  `raw_jobs` row has `first_seen_basis = 'observed'` and a non-null valid
  `first_seen_at`. Legacy rows (`legacy_baseline` or null `first_seen_at`) are
  excluded from new counts, facets, and latency even if a legacy marker was
  initialized or the id appears in `new_job_ids`; unresolved and duplicate
  references are counted separately (only the first occurrence counts).
  Confirmed DE uses `normalizeCountryCode(country_code) = 'DE'`; confirmed
  student uses the existing `getStudentEvidence` classifier over stored
  `employment_types`, title, and description, with no Gemini or per-user
  filtering.
- **First-seen latency:** provider `posted_at` to `first_seen_at` distributions
  (min/p25/median/p75/p90/max/average, buckets `<=1h`, `<=24h`, `<=7d`, `<=30d`,
  `>30d`) with explicit exclusion counts for `date_unknown`, missing provider
  date, legacy basis, null first-seen, and missing postings.
- **Cohorts and sources:** per-source/task rows with totals, last attempt
  metadata and age relative to `windowEnd`, trailing empty and error
  (`failed`/`persist-failed`) streaks, last-attempt state counts and lists,
  skipped keys, and catalog membership; new-source cohort from catalog rows
  created inside the window joined to attempts/confirmed counts (context for
  external catalog changes, not causal evidence); background discoveries by mode
  and source (confirmed new + DE/student/DE-student, plus general inventory
  outside the DE-student focus); insights covering gate status, coverage span,
  reconciliation, exclusions, cohorts, catalog gaps/orphans, and the historical
  snapshot caveat.

### Cursor-rotation reconstruction

Rotation coverage follows `dispatch-cursor.ts` over the current active catalog:
canonical tasks are companies sorted by `created_at asc`, `id asc`, with `local`
before `global` for the same company. Attempts are grouped into runs ordered by
earliest `selected_at` (tiebreak `run_id`) and mapped onto canonical indices.

The first in-window run may start mid-rotation, so `source-baseline-rotation-start.ts`
infers its true cyclic start from the longest contiguous forward attempt set
instead of assuming index 0. Later runs resume at `(lastStartedCursor + 1) mod
taskCount`, where the cursor advances only across a contiguous started prefix
from the run's start index; a skipped mid-batch task stops the cursor so the
next run retries that task. A rotation segment closes only on a canonical
end→start wrap (previous index was the final task and the next index is lower),
so mid-batch stalls do not create false rotations. A rotation is complete when
every canonical task started at least once inside the segment; per-rotation
per-source selected/started/state counts and uncovered task keys are reported,
and attempted keys absent from the current active catalog are listed as orphans
(deactivated sources can appear only as orphans).

### Evidence gate

`buildEvidenceGate` sets `met` only when the frozen window contains at least one
attempt, covers ≥14 days, and has ≥4 complete rotations; unmet reasons are
explicit. A production probe at merge showed `source_fetch_attempts` 0 rows and
0 runs, `raw_jobs` 0 observed / 23,326 `legacy_baseline` (no observed
`first_seen_at`), and 285 catalog companies (263 active / 263 active pipeline
tasks), so the gate is unmet and #184 remains open On Hold with the evidence
comment. No scheduler H behavior ships in C3.

## Verification

Tests cover selector static/runtime guarantees, migration shape/idempotency/RLS/
rollback comments and generated types, frozen window/order/clock-drift
determinism, UTC zone rejection, input digest mutation visibility, inclusive
boundaries, legacy exclusion and duplicate/unresolved references, facet
classification, latency exclusions/buckets, cohorts/streaks, catalog gaps/
orphans and unavailable-catalog paths, new-source/background discoveries,
evidence-gate thresholds, rotation reconstruction from mid-rotation starts
across 12 runs with 4 complete rotations, skipped mid-batch cursor behavior,
single complete-batch rotation, CLI dry-run/argument validation/output writing,
and loader pagination/error handling. Live smoke verified service-role
insert/select/update/delete, trigger-maintained `updated_at`, anon denial, and
CLI dry-run exit 0.

## Lesson

A gate is only as trustworthy as its window and rotation accounting. Assume an
in-window run can begin mid-rotation and infer the cyclic start from the
contiguous attempt set; split rotations only at canonical end→start boundaries
so skipped mid-batch tasks do not create phantom rotations or advance the
cursor past the skipped task. Freeze timestamps, queries, and an input digest in
the report itself, exclude legacy rows structurally rather than trusting
markers, and keep the new state table unreachable from production selection
(proved statically and at runtime) until the evidence gate is actually met.
