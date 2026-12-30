---
date: 2026-12-30
category: features
tags: [scheduler, shadow, source_schedule_state, observations, evidence_gate, cron, report]
files:
  [
    supabase/migrations/20261230160000_source_schedule_shadow_observations.sql,
    src/lib/database.types.ts,
    src/lib/source-schedule-policy-types.ts,
    src/lib/source-schedule-stagger.ts,
    src/lib/source-schedule-yield.ts,
    src/lib/source-schedule-classification.ts,
    src/lib/source-schedule-selection-order.ts,
    src/lib/source-schedule-selection.ts,
    src/lib/source-schedule-transitions.ts,
    src/lib/source-schedule-shadow-flag.ts,
    src/lib/source-schedule-shadow-store.ts,
    src/lib/source-schedule-shadow-recorder.ts,
    src/lib/source-schedule-shadow-report-types.ts,
    src/lib/source-schedule-shadow-report.ts,
    src/lib/source-schedule-shadow-report-loader.ts,
    src/lib/source-schedule-shadow-report-cli.ts,
    src/scripts/source-schedule-shadow-report.ts,
    src/lib/runner.ts,
    src/lib/cron/fetch-jobs.ts,
    src/lib/__tests__/schedule-state-selector-never-reads.test.ts,
    src/lib/__tests__/source-schedule-fixtures.ts,
    src/lib/__tests__/source-schedule-selection-core.test.ts,
    src/lib/__tests__/source-schedule-selection-background.test.ts,
    src/lib/__tests__/source-schedule-selection-yield-spill.test.ts,
    src/lib/__tests__/source-schedule-selection-modes-stagger.test.ts,
    src/lib/__tests__/source-schedule-transitions-valid.test.ts,
    src/lib/__tests__/source-schedule-transitions-skip.test.ts,
    src/lib/__tests__/source-schedule-transitions-failures.test.ts,
    src/lib/__tests__/source-schedule-shadow-observation.test.ts,
    src/lib/__tests__/source-schedule-shadow-runner.test.ts,
    src/lib/__tests__/source-schedule-shadow-report.test.ts,
    src/lib/__tests__/source-schedule-shadow-report-cli.test.ts,
    src/lib/__tests__/source-schedule-shadow-migration.test.ts,
  ]
---

# Shadow scheduler policy and observational evidence gate

## Problem

Before scheduler work H can change production selection, the priority/background
policy needs an evaluation against real catalog behavior without altering any
real traffic. The shadow tooling must compute deterministic hypothetical hybrid
selections from the reserved `source_schedule_state` table and rolling persisted-
new yield, record one actual-vs-hypothetical snapshot per cron run, and report
whether enough observational data exists — while keeping the existing
cursor-selected 40 tasks, HTTP work, upserts, cache, email, and `last_cron_at`
byte-for-byte unchanged. Production activation belongs to #189 and requires
separate Kimi/owner approval; #187 is observational tooling only.

## Schema

Migration `20261230160000_source_schedule_shadow_observations.sql` adds additive
standalone `public.source_schedule_shadow_observations` keyed by `run_id`:

- `observed_at`, `policy_version`;
- `actual_selected_task_keys`, `hypothetical_selected_task_keys`,
  `hypothetical_core_task_keys`, `hypothetical_background_task_keys` (text
  arrays, default empty);
- `core_deferred_count` (≥0), `max_due_lateness_ms` (≥0),
  `capacity_infeasible`;
- `due_core_count` (≥0), `due_background_count` (≥0);
- `selection_snapshot` (jsonb: policy version, generated timestamp,
  actual-vs-hypothetical comparison keys, full hypothetical selection),
  `created_at`.

Indexes cover `observed_at` and `(policy_version, observed_at)`. RLS is enabled
with no policies; `public`, `anon`, and `authenticated` are revoked and
`service_role` holds `select`/`insert`/`update`/`delete`. The header documents
rollback (`drop table if exists public.source_schedule_shadow_observations`) and
the independent `SOURCE_SCHEDULE_SHADOW_ENABLED=false/0/off/no` disable path.
The migration is applied to production with live insert/select/delete and
anon-denial smoke; `database.types.ts` carries the table types.

## Shadow policy fixture

`source-schedule-policy-types.ts` defines the shadow-only `shadow-hybrid-v1`
fixture:

- 40 slots per run = 32 core + 8 reserved background; 12-hour focus / 24-hour
  watch targets; nominal core capacity 64 slots/day (two runs/day);
- rolling yield window 20 valid samples; low-relevance threshold 3 valid
  samples; hard-failure review threshold 2; transient backoff 30m exponential
  capped at 6h; stagger jitter max 15m;
- evidence gate requires 7 days and 1 complete rotation.

All policy values are shadow fixtures, not production commitments. The
selection definition records that ranking uses `next_eligible_at` and rolling
persisted-new yield per valid attempt/request only, never response totals or
employer headquarters.

## Classification, due state, and yield

`source-schedule-yield.ts` groups attempts chronologically per task key
(`companyId:mode`). Valid completed samples require a started attempt in
`succeeded` or `empty` with a non-null `startedAt`; the rolling window uses the
last 20 valid samples, summing `newCount` (persisted new) and `requestAttempts`
for `persisted_new_per_attempt` and `persisted_new_per_request`.
`provider_raw_count`, `normalized_count`, `changed_count`, `unchanged_count`,
response totals, and employer headquarters are explicitly excluded.
`valid-empty` is a completed valid sample, not a failure.

`source-schedule-classification.ts` resolves per task:

- **Due state:** active `paused_until`, active `pause` override, or
  `dueClass='paused'` with no until blocks scheduling; active `defer` override
  sets not-due until; explicit pins and active `force_due` overrides force due;
  `reviewState='needs_review'` holds unless pinned/force_due; otherwise due when
  `nextEligibleAt <= now`, or when `nextEligibleAt` is null and `dueClass` is
  not `not_due`/`paused`. Lateness is `max(0, now - due_at)` with `due_at`
  taken from `nextEligibleAt` when it is in the past, otherwise `now`.
- **Health state:** `never-attempted`, `healthy`, `valid-empty`,
  `transient-failure` (`failed` with `network`/`rate_limited`/`aborted`/
  `provider_error`/`budget_exhausted`), `hard-failure` (other `failed`), and
  `persistence-failure` (`persist-failed`). Persistence failures remain distinct
  from transient/hard failures and low-relevance.
- **Cadence/lane:** pinned tasks resolve to focus/watch (default focus) and core
  lane. Explicit `focus`/`watch` state stays core; explicit `background`,
  `lowRelevanceCount >= 3`, or a reviewed background cadence resolves to
  background lane. Never-attempted tasks default watch cadence but background
  lane so they enter exploration; other tasks focus when rolling persisted new
  > 0, otherwise watch. Low-relevance count is the max of stored count and the
  trailing zero-new valid-sample streak capped at the rolling window (the streak
  stops at non-valid/failed/skipped samples or any `newCount > 0`).

## Selection and capacity

`source-schedule-selection-order.ts` builds canonical active-catalog tasks from
`ats_companies` (`is_active`, preserving both `pipeline_local` and
`pipeline_global` modes) ordered by `created_at asc`, `id asc`, local before
global.

- **Core:** only due, unpaused, non-review-held core-lane candidates; ordered
  pinned first, earliest eligibility, highest persisted-new per attempt, highest
  persisted-new per request, fairness cycle key, stable task key. Top 32 fill
  core slots; the rest become deferred.
- **Background:** only due, unpaused, non-review-held background-lane
  candidates. Never-attempted tasks order first FIFO by `created_at`, then
  fairness cycle key and stable key; attempted background tasks order by
  eligibility (`due_at`), fairness key, and stable key. The background cap is
  `min(40 - coreSelected, 8 + (32 - coreSelected))`: the 8 reserved exploration
  slots are always available even when 41+ core sources are due, unused core
  slots spill into background, and total selected tasks never exceed 40.
- **Capacity:** core selection is capped at 32 even when more are due. Explicit
  pinned core demand over 32/run or total due core demand over 64/day sets
  `capacity_infeasible` with reasons; `core_deferred_count` counts deferred due
  core tasks and `max_due_lateness_ms` is the maximum lateness among them.

Staggered due times use a deterministic SHA-256 hash of the task key:
`completedAt + cadence + (hash % jitterWindow)` where jitter is
`min(15m, floor(interval / 8))` (minimum 1 ms), so restarts do not herd tasks at
one instant. `buildStaggeredInitialDueTimes` spreads initial due times across an
interval deterministically.

## State transitions

`source-schedule-transitions.ts` applies attempt outcomes chronologically:

- **Skipped/unstarted/selected:** classified `not-started`, no state change, no
  fairness/cycle advance, `skip_reason` `skipped_or_unstarted` or
  `unstarted_or_incomplete`.
- **Succeeded / valid-empty:** updates last selected/started/completed/success,
  advances fairness cycle key (`000001`, incrementing numeric keys), resets
  transient/hard failure counts, increments low-relevance on zero-new samples
  (resets to 0 on `newCount > 0`), sets `cadenceClass` to background at 3 valid
  low-relevance samples, recovers from background to focus on `newCount > 0`
  while preserving explicit focus/watch, and sets staggered next eligibility
  with `dueClass='not_due'`.
- **Persistence failure:** advances started timestamps/fairness and schedules the
  next staggered cadence slot without incrementing transient/hard/low-relevance
  counters.
- **Transient failure:** advances started/fairness, increments transient count,
  and schedules exponential backoff from completion (`30m * 2^(count-1)`, capped
  at 6h).
- **Hard/config failure:** advances started/fairness, increments hard count, and
  enters `reviewState='needs_review'` at count 2 with `reviewUpdatedAt`, then
  schedules the staggered cadence.

Batch application (`applyShadowAttemptOutcomes`) processes attempts in
chronological order and does not create or advance states for skipped/unstarted
tasks; existing states are preserved unchanged.

## Observational recording in real cron runs

`SOURCE_SCHEDULE_SHADOW_ENABLED` is independent of telemetry:
`source-schedule-shadow-flag.ts` treats missing/blank as enabled and
`0`/`false`/`off`/`no` (case-insensitive, trimmed) as disabled; disabled calls
skip all database access.

`fetch-jobs.ts` exposes `selectedTaskKeys` from the existing cursor-selected
batch without changing selection, ordering, or dispatch. `runner.ts` keeps the
existing cursor-selected 40 tasks, HTTP work, upserts, cache, email, and
`last_cron_at` unchanged, and after `cron_logs_v2` insertion (before the email
phase) calls `recordShadowObservationBounded` at the run-start timestamp
(`new Date(startMs).toISOString()`) with a 295s deadline guard and a 4s timeout.

`source-schedule-shadow-recorder.ts` loads `source_schedule_state`,
`source_fetch_attempts`, and `ats_companies` through paginated `.range` loops
(1,000-row pages with deterministic ordering). History attempts are deduped by
`runId:taskKey` and exclude the current `runId`, so the hypothetical selection
is computed from pre-run state. Telemetry collection is not required for
recording. The recorder calls `selectShadowSchedule()` and inserts one observation
row containing the actual key list, hypothetical key lists/core/background
lists, deferral/lateness/capacity/due counts, and `selection_snapshot` with
actual-vs-hypothetical comparison (`overlap`, `actual_only`, `hypothetical_only`,
`actual_preserved: true`) and the full hypothetical selection. It never writes
`source_schedule_state`. Load/insert errors, thrown errors, and timeouts are
caught/logged and return `recorded: false`; real run results and mutations stay
unchanged (covered by runner integration tests comparing shadow-enabled and
disabled runs and insert failure/throw scenarios).

## Frozen shadow evidence report

`source-schedule-shadow-report.ts` builds a deterministic read-only report from
`source_schedule_shadow_observations` and the current `ats_companies` catalog;
the CLI `src/scripts/source-schedule-shadow-report.ts` requires
`--window-start` and `--window-end` with an explicit UTC zone (normalized UTC ISO,
start < end), supports `--dry-run` (prints the frozen window/criteria without
querying or writing) and `--output` (exact JSON while stdout also prints it),
and rejects unknown/missing arguments. `generated_at` defaults to window end and
the report is marked `read_only: true`, `shadow_only: true`,
`production_scheduling_enabled: false`.

Report contents:

- **Window/definitions/policy:** report/output versions, frozen window, policy
  fixture, shadow-selection and actual-preservation definitions.
- **Per-observation comparison:** observed/run/policy identity, actual vs
  hypothetical selected counts, core/background counts, overlap count,
  actual-only/hypothetical-only task keys, deferral/lateness/capacity/due
  counts.
- **Aggregate:** observation count, actual/hypothetical/overlap/only totals,
  max core deferred count, max due lateness, capacity-infeasible run count, due
  core/background totals.
- **Rotation coverage:** observations ordered by `observed_at`/`run_id` inside
  the frozen window; contiguous observation segments add each observation's
  actual selected task keys that belong to the current active canonical catalog;
  a complete rotation is counted when a segment covers every canonical task key,
  then the segment resets. Covered/uncovered keys and canonical task count are
  reported.
- **Evidence gate:** requires ≥7 days of frozen window, ≥1 complete active-
  catalog rotation, and ≥1 in-window observation/comparison. `met` is true only
  when all conditions hold; unmet reasons are listed. The gate always carries
  `production_activation_authorized: false`,
  `evaluation_status: "on_hold"`, and a note that production activation belongs
  to #189 and requires separate Kimi/owner approval.

## Selector guarantee

`schedule-state-selector-never-reads.test.ts` preserves the non-production
boundary:

- every non-test `src` file except `src/lib/source-baseline-*`,
  `src/scripts/source-baseline-report.ts`,
  `src/lib/source-schedule-shadow-store.ts`,
  `src/scripts/source-schedule-shadow-report.ts`, and
  `src/lib/database.types.ts` must not contain the `source_schedule_state`
  literal;
- selector files (`src/lib/cron/*.ts`, `runner.ts`, `ats-bridge.ts`,
  `/api/cron/route.ts`) must not import baseline-report modules and, except
  `runner.ts`'s observational recorder import, must not contain
  `source-schedule-*`;
- runtime guards still verify `loadDispatchCursorFromDB` touches only
  `app_config`, scheduled task ordering/rotation uses no DB, and
  `fetchAllCompanyJobs` performs no DB/RPC call.

No production scheduler reads `source_schedule_state` or
`source_schedule_shadow_observations`; shadow recording never writes
`source_schedule_state`.

## Verification and current status

Tests cover the policy fixture constants, core selection with 41 due core
sources retaining 8 background slots and ≤40 total, deferral/lateness and
`capacity_infeasible` for pins and >64/day demand, yield ranking ignoring
response totals/HQ, mode preservation and deterministic stagger, background full
cycle/FIFO/unused-core spill/skipped fairness, valid-empty vs transient/hard/
persistence failure paths, demotion after 3 valid samples and recovery,
observation flag/error isolation/no state writes/pagination, runner integration
with unchanged fetch/RPC/upsert/cursor/email/`last_cron_at` and isolated insert
failures, report comparison/rotation/gate on-hold behavior and invalid window
rejection, CLI dry-run/output, selector guard, and migration typing/RLS/rollback.

At merge, the production C3 probe still showed 0 `source_fetch_attempts` rows,
0 observed `raw_jobs`, and 23,326 `legacy_baseline` rows, so the C3 baseline and
shadow observation window have not accumulated. **#187 remains open On Hold**
pending the C3 baseline plus one complete catalog rotation and seven days of
shadow observations. Production activation belongs to **#189** and requires
separate Kimi/owner approval; no activation has shipped.

## Lesson

Shadow policy evaluation must be provably non-interfering: keep the real
selection path untouched, record hypothetical snapshots from pre-run state
excluding the current run's attempts, bound recording with a deadline/timeout
before the time-sensitive email phase, and isolate every failure. Report
activation eligibility as an explicit gate with fixed false activation flags so
an evidence report can never silently become a production scheduler, and keep
the state table read-only for shadow code with a static guard that proves
selector entrypoints never import shadow modules.
