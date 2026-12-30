---
date: 2026-12-30
category: features
tags: [smartrecruiters, ats, hydration, pagination, cron, caching, warnings]
files:
  [
    src/lib/sources/ats/smart-recruiters.ts,
    src/lib/sources/ats/smart-recruiters-detail.ts,
    src/lib/sources/ats/smart-recruiters-hydration.ts,
    src/lib/sources/ats/known-jobs.ts,
    src/lib/sources/ats/request-telemetry.ts,
    src/lib/runner.ts,
    src/app/api/admin/test-ats/route.ts,
    supabase/migrations/20261230135000_add_smartrecruiters_description_hydrated_at.sql,
    src/lib/__tests__/smart-recruiters-reuse.test.ts,
    src/lib/__tests__/smart-recruiters-reuse-budgets.test.ts,
    src/lib/__tests__/smart-recruiters-reuse-rollback.test.ts,
    src/lib/__tests__/smart-recruiters-known-jobs.test.ts,
    src/lib/__tests__/smart-recruiters-paging.test.ts,
    src/lib/__tests__/smart-recruiters-paging-budgets.test.ts,
    src/lib/__tests__/smart-recruiters-paging-safety.test.ts,
    src/lib/__tests__/smart-recruiters-paging-abort.test.ts,
    src/lib/__tests__/smart-recruiters-paging-rollback.test.ts,
    src/lib/__tests__/runner-smartrecruiters-known-jobs.test.ts,
  ]
---

# SmartRecruiters: bounded description reuse and guarded full-board pagination

## Problem

After the section-parsing fix (#178), SmartRecruiters still hydrated every listed
posting on every run even when the stored description was recent and nonblank. Sampled
list/detail payloads expose no reliable revision timestamp, and a tested `If-None-Match`
returned 200 rather than 304, so revision-based validation was not available. Bounded
nonblank reuse with an explicit age ceiling was required instead of an unbounded cache.

Separately, the postings endpoint page cap is 100 items even when a larger `limit` is
requested, while Ramboll's list reported `totalFound = 1150`. First-page enumeration saw
only 100 postings and had no honest way to surface the remaining work, cost, or
enumeration failure.

## Freshness contract and persistence

Migration `20261230135000_add_smartrecruiters_description_hydrated_at.sql` adds nullable
`raw_jobs.description_hydrated_at`. The timestamp advances only after a 2xx detail
response yields validated nonempty `JobAdSection` text; reuse, failure, blank output, and
stale fallback preserve the old text and timestamp. Existing `created_at`/`fetched_at`
cannot measure hydration age because they track row creation/fetching, not description
hydration.

A stored description is fresh iff it is nonblank, `description_hydrated_at` parses, age
is `>= 0` (future timestamps are due), and age `< 7 days`. The exact 7-day boundary,
expired, null/invalid age, blank, unseen, and previously failed-hydration postings all
hydrate. Reused text still rebuilds raw input from current list metadata and runs
`processJobs`, so title/location/date/mode/employment stay current.

Known state loads from `raw_jobs` in 1,000-row `.range` pages ordered by `id` and is keyed
by the canonical `raw_jobs.id` via `smartRecruitersDescriptionKey`/`canonicalPostingId`
(the same identity the bridge persists). A failed page clears the cache so the run fails
safe by hydrating rather than skipping from an incomplete snapshot.

## Reuse and hydration budgets

`smart-recruiters-hydration.ts` plans hydration for the listed set:

- Fresh known descriptions are reused with zero detail requests and counted
  `cacheReused` (and record a C2 cache-hit detail telemetry count).
- Due jobs order unseen/blank/null-age newest-first by `releasedDate`, then expired
  oldest-first by hydration timestamp, with provider-id tiebreak.
- Detail requests are capped at `min(listed, 100)` per company and 100 per crawl run,
  with concurrency 5 and 500 ms pacing between batches, preserving `safeFetch` host-lane,
  stagger, and abort semantics. The per-run budget resets before the cron fetch and in
  `/api/admin/test-ats` per caller. Abort preflight prevents launching further batches or
  requests.
- Overflow defers unseen jobs (omitted and warned) or retains known nonblank text as an
  explicit stale fallback; `ageStarved` counts expired jobs left stale without a failure
  reason. Blank output never replaces known text. A batch with nothing hydrated, reused,
  or stale returns `ok:false`.

Timestamp persistence happens after the lineage upsert: the runner derives upsert-confirmed
persisted IDs from `upsertRawJobsWithOutcomes` (`outcomes` when lineage is enabled,
otherwise fetched IDs minus `nonPersistedIds`) and flushes only those IDs, dropping
pending entries outside the set. Flush updates are grouped by timestamp and chunked by
5,600 encoded characters; failures/throws return error strings appended to the run's
`errors` (not aborting the run), and failed chunks remain pending for retry.

## Guarded pagination walk

`enumerateSmartRecruiters` in `smart-recruiters-detail.ts` requests
`GET https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100&offset=<cursor>`:

- **Strict page validation:** `totalFound` must be an integer `>= 0`, `limit` an integer
  `>= 1`, `offset` an integer `>= 0`, `content` an array, and every entry must normalize
  with string `id`/`name`/`ref`; otherwise the page is malformed.
- **Cursor/termination:** the walk advances by the server-confirmed returned count (never
  the requested limit), rejects a response whose `offset` differs from the requested
  cursor, rejects a changed `totalFound` after page 1, dedupes provider IDs, tracks unique
  `listed` vs raw `returned`, ends `complete` once `offset >= totalFound`, and stops at a
  100-page (10,000-posting) safety cap.
- **Abort rules:** malformed page, empty page before `totalFound`, non-advancing/mismatched
  cursor, changing total, page overshoot, duplicate/no-progress page adding zero new IDs,
  abort/deadline between or during list requests, or page cap yield `ok:false` with empty
  jobs and `partial` walk state/reason. Enumeration failure is distinct from hydration
  failure; partial content is discarded and prior known data remains untouched.
- **Rollback:** `SMARTRECRUITERS_PAGING_DISABLED` (`1`/`true`/`on`/`yes`, parsed at call
  time) stops after page one and marks `state=deferred reason=paging-disabled` when more
  pages exist, while preserving parsing, reuse, timestamps, stale fallback, and hydration
  budgets.
- **Request cost:** `P + N + S + F` — list pages plus new/blank, due-stale, and
  retry/failure detail attempts bounded by the reuse budgets, never one detail call per
  page item. List metadata additionally maps `typeOfEmployment.id/label` and
  `location.remote`/`location.hybrid` to employment/workplace fields; fresh-description
  reuse still depends only on `description_hydrated_at`, not these metadata fields.

## Failure matrix and warnings

Detail failures classify as `network`/`http`/`json`/`schema`/`blank`; detail refs outside
`https://api.smartrecruiters.com/v1/companies/` fail as `schema` without a request.
Hydration warnings carry `listed`, `hydrated`, `staleFallback`, `failed`, `deferred`,
`blankInvalid`, `cacheReused`, `budgetDeferred`, `detailRequests`, `due`, `dueNew`,
`dueStale`, `ageStarved`, and per-reason counts. List walk warnings carry `listed`,
`returned`, `total`, `pages`, `state`, and optional `reason`; clean single-page
all-hydrated runs stay warning-free.

## Rollback flags

- `SMARTRECRUITERS_REUSE_DISABLED=1/true/on/yes` — every listed posting hydrates (no
  reuse skipping); parsing, timestamp advancement, stale fallback, and nonblank safeguards
  stay active.
- `SMARTRECRUITERS_PAGING_DISABLED=1/true/on/yes` — first-page enumeration only; parsing,
  reuse, timestamps, stale fallback, and budgets stay active.

## Verification

Canaries (bounded read-only probes, no DB writes): Lendi cold `ok=true rawCount=70
jobs=70 nonblank=70`, 1 list + 70 detail requests, no warnings; immediate revisit
`rawCount=70 jobs=70`, 1 list + 0 detail requests, `cacheReused=70`. Ramboll cold
`ok=true`, 12 list calls (`offset=0..1100`, all `limit=100`) + 100 detail calls,
`rawCount=1150`, `jobs=100`, `deferred=1050`, `budgetDeferred=1050`, walk warning
`listed=1150 returned=1150 total=1150 pages=12 state=complete` plus hydration
`listed=1150 hydrated=100 ... deferred=1050 budgetDeferred=1050 detailRequests=100
due=1150`.

Unit suites cover fresh/expired/exact-boundary/future/null-age/blank/unseen/failed
hydration decisions, budget ordering/caps, abort without leaked requests, persisted-only
flush and chunking, detail-ref host rejection, page boundaries, duplicates, changing
totals, malformed pages, no-progress, page cap, rollback flags, metadata mapping, and
preserved C2 cache-hit telemetry.

## Lesson

Persist an explicit hydration timestamp so freshness has one unambiguous source, bound
every fan-out with ordered budgets and persisted-only writes, and treat pagination as a
guarded walk with explicit states and abort reasons rather than trusting a requested
limit or silently returning a partial page as complete.
