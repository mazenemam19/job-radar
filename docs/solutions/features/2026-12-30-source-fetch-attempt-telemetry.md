---
date: 2026-12-30
category: features
tags: [cron, telemetry, source_fetch_attempts, yield, admin, report, postgres]
files:
  [
    src/lib/cron/source-fetch-attempt-types.ts,
    src/lib/cron/source-fetch-attempts.ts,
    src/lib/cron/source-fetch-attempts-persistence.ts,
    src/lib/cron/source-fetch-attempts-run.ts,
    src/lib/cron/fetch-jobs.ts,
    src/lib/sources/ats/request-telemetry.ts,
    src/lib/sources/ats/http.ts,
    src/lib/sources/ats/workable.ts,
    src/lib/runner.ts,
    src/lib/cron/upsert-raw-jobs.ts,
    src/lib/ats-bridge.ts,
    src/lib/source-fetch-telemetry-report-types.ts,
    src/lib/source-fetch-telemetry-report.ts,
    src/app/api/admin/source-yield/route.ts,
    supabase/migrations/20261230140000_source_fetch_attempts.sql,
    supabase/migrations/20261230145000_source_fetch_attempts_hardening.sql,
    src/lib/__tests__/source-fetch-attempts.test.ts,
    src/lib/__tests__/source-fetch-attempts-persistence.test.ts,
    src/lib/__tests__/source-fetch-attempts-runner.test.ts,
    src/lib/__tests__/request-telemetry.test.ts,
    src/lib/__tests__/source-fetch-telemetry-report.test.ts,
    src/app/api/admin/source-yield/route.test.ts,
  ]
---

# Source fetch attempt facts, request telemetry, and frozen yield report

## Problem

Cron logs recorded only `total_fetched`, errors, warnings, and per-source
`fetched`/`errors`. They could not answer how much HTTP work a source cost, whether a
source returned a valid zero or failed, whether provider rows actually persisted, or how
many new relevant postings (DE / student) a company×mode task produced per run. Response
volume (`fetched`) is not discovery yield, and an upsert failure must not look like new
yield.

## Data model

Migration `20261230140000_source_fetch_attempts.sql` adds the fact table
`public.source_fetch_attempts` keyed `(run_id, company_id, mode)` — one immutable row per
selected company×mode task per run — and nullable `cron_logs_v2.run_id` for the shared
run identity. `20261230145000_source_fetch_attempts_hardening.sql` adds the
`new_job_ids` parity constraint (`new_count = coalesce(array_length(new_job_ids,1),0)`).

The row records trigger/identity, lifecycle timestamps and `duration_ms`, state, error
class/message, cooldown/budget flags, provider raw/normalized/valid-empty counts, request
counters, persistence and lineage outcome counts, new DE/student facets, `partial_persist`,
`new_job_ids`, and `unpersisted_job_ids`. Check constraints enforce:

- state/valid-empty parity (`state = 'empty'` iff `valid_empty_count = 1`);
- request parity (`request_attempts = initial_request_count + retry_count =
  list_request_count + page_request_count + detail_request_count`;
  `retry_after_429_count <= retry_count`);
- `upsert_failure_count = coalesce(array_length(unpersisted_job_ids,1),0)` and
  `new_count = coalesce(array_length(new_job_ids,1),0)`;
- `partial_persist = (upsert_failure_count > 0 and persisted_count > 0)`;
- lineage reconciliation (`not lineage_enabled or new + changed + unchanged = persisted`);
- facet bounds (`new_de_count <= new_count`, `new_student_count <= new_count`,
  `new_de_student_count <= least(new_de_count, new_student_count)`).

RLS is enabled with no policies; `public`, `anon`, and `authenticated` are revoked and
only `service_role` holds `select`/`insert`. Indexes cover
`(company_id, mode, selected_at desc)` and `selected_at desc`. The migration header
documents rollback: collection is disabled by flag, and dropping the standalone table
does not affect scraping or cursor state; `cron_logs_v2.run_id` may remain or be dropped.

## Run identity, lifecycle, and states

`runner.ts` threads the existing `/api/cron` lock token as `runId` plus the trigger into
`fetchAllCompanyJobs`; each task draft is created when selected (`source-fetch-attempts.ts`).
When telemetry collection finishes, the runner writes `cron_logs_v2.run_id`, inserts the
attempt rows, logs the measured telemetry overhead, and returns optional
`source_attempt_telemetry` (`enabled`, `attempt_count`, `db_ms`, `overhead_ms`,
`logging_ms`).

States are:

- `selected` — draft before settlement (also preserved as a fact if a task never settles);
- `skipped` — task not started because the deadline/abort was already reached:
  `duration_ms = null`, started timestamp null, `budget_exceeded = true`,
  `error_class = skipped_time_budget`;
- `succeeded` — provider result with rows and no error;
- `empty` — provider success with zero rows (`valid_empty_count = 1`, never a failure or
  abort);
- `failed` — result error classified (`cooldown`, `budget_exhausted`, `network`,
  `rate_limited`, `http_error`, `parse_error`, `hydration_failed`, `invalid_response`,
  `provider_error`) or an abort (`failed` with `error_class = aborted`);
- `persist-failed` — a succeeded fetch whose upsert left jobs unpersisted.

## Reconciliation and facets

`source-fetch-attempts-persistence.ts` finalizes attempts against
`upsertRawJobsWithOutcomes`:

- `inputIdToResolvedId` maps input canonical IDs to legacy-resolved `raw_jobs.id`s before
  outcome lookup.
- Cross-chunk duplicate outcomes merge preferring `inserted` over `changed` over
  `unchanged`.
- A canonical posting shared by multiple tasks is owned by the first successful attempt;
  other attempts still count it persisted but as `unchanged`, so new yield counts once.
- Jobs with no outcome or present in `nonPersistedIds` are excluded from persisted/new
  yield and appended to `unpersisted_job_ids`; `upsert_failure_count` tracks that list and
  partial persistence sets `partial_persist`.
- Lineage-enabled writes reconcile `new + changed + unchanged = persisted`.
  Lineage-disabled runs set `lineage_enabled = false`, count persisted rows from the
  fetched set minus `nonPersistedIds`, and leave outcome/facet counts at zero rather than
  fabricating them.
- New DE/student/DE-student facets are counted only from persisted `inserted` rows using
  `country_code` normalized to `DE` and `getStudentEvidence(job).taggedWorkingStudent`
  (D1 evidence + A attribution), with no live Gemini or per-user filtering. Response
  `fetched` remains response volume; new yield means persisted new rows.

## Request telemetry

`request-telemetry.ts` uses `AsyncLocalStorage` to scope one collector per company×mode
task (`fetch-jobs.ts` wraps only the `fetchCompany` call, so cursor selection/order and
dashboard paths are untouched; no dashboard load creates an ATS request).

- Shared `safeFetch` records every actual attempt — initial request plus each 429 retry —
  with status class (`2xx`/`3xx`/`4xx`/`5xx`/`429`/`network`/`aborted`), whether it was a
  429 retry, and attempt duration. `safeFetch` classifies page requests by `page > 1`,
  `cursor`, or `offset > 0`; detail URLs by SmartRecruiters
  `/v1/companies/{slug}/postings/{id}`, BambooHR `/careers/{slug}/detail`, and Workable
  widget job paths; everything else is `list`.
- Workable's separate queued/retried wrapper records the same attempt facts with explicit
  `list`/`detail` kinds, and both Workable known-description reuse and SmartRecruiters
  fresh-description reuse record cache-hit detail counts without incrementing actual
  detail requests.
- Attempts and kinds are bounded by the database constraints, so `request_attempts` is
  always the actual HTTP attempts (not logical wrapper calls), and cache hits are
  visible separately.

## Frozen yield report and read-only route

`source-fetch-telemetry-report*.ts` builds a deterministic report frozen at
`snapshotAt` (defaults to `generatedAt`; attempts after the snapshot are excluded):

- rolling 7- and 28-day windows guarded by `selected_at >= windowStart`, summed across
  states and per task;
- per-task and summary yields: new / new DE / new student / new DE-student per attempt
  and per request, plus persisted/upsert-failure and request-kind totals;
- last attempt, trailing empty streak (consecutive `empty`), trailing error streak
  (consecutive `failed`/`persist-failed`), started-task duration summary (last, average,
  max), and provider-posted-to-first-seen latency from unique `new_job_ids` resolved
  through `raw_jobs` posting facts (excluding `date_unknown` and missing timestamps with
  counts).
- Task ordering is deterministic (`companyId:mode`); the report carries `readOnly: true`
  and is not consumed by any scheduler or ranking logic.

`GET /api/admin/source-yield` (`requireAdmin`) loads every attempt in the 28-day window
with deterministic ordering (`selected_at desc, run_id, company_id, mode`) and `.range`
pages of 1,000 until a short page, loads `raw_jobs` posting facts in chunks of 150, and
returns the report with
`query: { pageSize, attemptsLoaded, truncated: false }`. It performs no writes.

## Disable path and failure handling

`SOURCE_FETCH_TELEMETRY_ENABLED` defaults on; `0`/`false`/`off`/`no` disables attempt
collection without changing cursor identity or task order. Telemetry finalize/flush
failures are caught, logged, and surfaced as warnings; a failed `source_fetch_attempts`
insert becomes a warning and scraping still completes. `source_attempt_telemetry` stays
present with measured `db_ms`/`overhead_ms`/`logging_ms` (or `enabled: false` when
disabled).

## Verification

Tests cover one fact per selected task for succeeded/empty/failed/skipped outcomes,
valid-empty distinct from failure/abort, aborted-task classification, initial vs 429
retry and list/page/detail classification (including Workable and cache hits), request
classification for cursor/offset URLs, outcome reconciliation and legacy resolved IDs,
cross-chunk duplicate outcome merge, shared canonical posting counted new once, partial
and total upsert failure excluding unpersisted jobs from new yield, lineage-disabled rows
without fabricated facets, telemetry env parsing, cursor order unchanged with telemetry
disabled, no ATS request on dashboard rebuild, frozen report determinism/windows/streaks/
latency, telemetry flush error/throw resilience in the runner, and the admin route's
auth guard, deterministic pagination, metadata, and read-only behavior.

## Lesson

Model yield from persisted outcomes, not response volume; keep valid zero, abort, and
persistence failure as distinct states enforced by database constraints; scope request
instrumentation at the shared HTTP boundary with per-task async context so every adapter
is covered without rewriting handlers; and expose diagnostics through a frozen,
paginated read-only report that scheduler code cannot consume.
