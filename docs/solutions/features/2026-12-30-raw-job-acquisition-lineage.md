---
date: 2026-12-30
category: features
tags: [raw_jobs, lineage, cron, upsert, postgres, rpc, concurrency]
files:
  [
    src/lib/cron/raw-job-lineage.ts,
    src/lib/cron/upsert-raw-jobs.ts,
    src/lib/runner.ts,
    src/app/api/cron/route.ts,
    supabase/migrations/20261230110000_raw_job_acquisition_lineage.sql,
    supabase/migrations/20261230130000_lineage_hardening.sql,
    src/lib/__tests__/raw-job-lineage.test.ts,
    src/lib/__tests__/cron-upsert-raw-jobs-lineage.test.ts,
    src/lib/__tests__/runner-lineage.test.ts,
  ]
---

# Raw-job acquisition lineage: first sight, last observation, and content revisions

## Problem

`raw_jobs` overwrote `created_at` and `fetched_at` whenever a canonical posting was
re-seen. Across the 22,260-row baseline, the two timestamps were equal even for 5,101
jobs whose provider dates were over 30 days old, so the table could not distinguish
discovery, a later revision, or repeated stock. Historical first-seen dates cannot be
recovered; inventing them would corrupt later scheduler and yield analysis.

The goal (#182, C1) is persistence instrumentation only: leave cursor selection,
filtering, cache/email, and retention unchanged while recording honest lineage.

## Data model

Migration `20261230110000_raw_job_acquisition_lineage.sql` adds nullable `first_seen_at`
plus `first_seen_basis` (`observed` | `legacy_baseline`), `last_seen_at`,
`last_seen_run_id`, `content_hash`, `revision_count` (not null, default 0), and
`last_changed_at`.

- A check constraint ties `observed` to a non-null `first_seen_at` and
  `legacy_baseline` to a null one, so a manufactured discovery time is impossible.
- Existing rows stay `first_seen_at = NULL` / `legacy_baseline` with
  `last_seen_at = coalesce(fetched_at, created_at)`, `content_hash = NULL`, and
  `revision_count = 0`. Their first observed write initializes the hash without
  counting a revision or a new discovery.
- New canonical inserts set `created_at = first_seen_at = last_seen_at = now()`,
  `first_seen_basis = 'observed'`, and `revision_count = 0`.

## Content hash: what counts as a change

`src/lib/cron/raw-job-lineage.ts` fingerprints normalized substantive fields and
hashes the JSON with SHA-256, prefixed as `v1:<sha256>`:

- Included: title, company, canonical URL (fragment dropped, `utm_*` params dropped,
  remaining query params sorted by code unit), description, location/country/country
  code/city/source_location, workplace type, sorted employment types, remote flag,
  salary, visa sponsorship, resolved work-authorization status and evidence, sorted
  language requirements and evidence, source country code, `date_unknown`, and a real
  `posted_at` (date-unknown fallback timestamps normalize to null).
- Excluded: observation timestamps, run ids, counters, and `date_unknown` fallback
  dates.
- Work authorization hashes the resolved value (`sponsorship_available` / `unclear`)
  through the same helper the upsert writer uses, so an implicit flag and its explicit
  equivalent produce the same hash instead of a spurious revision.

The version prefix is deliberate: the RPC compares the prefix before comparing the
digest, and a stored hash from a different version is silently re-baselined as
`unchanged`. A future fingerprint change therefore does not cause a global revision
storm.

## Atomic upsert boundary

Conflict handling moved into `public.jr_upsert_raw_jobs(p_rows jsonb, p_run_id text)`
(`returns table(job_id text, outcome text)`), called from
`upsertRawJobsWithOutcomes` in chunks of 500:

- The RPC dedupes incoming rows by id (first ordinal wins) and locks existing rows
  with `SELECT ... FOR UPDATE` in id order, so overlapping batches cannot deadlock.
- Existing row with NULL hash or a different hash version → `unchanged`, hash
  initialized, `revision_count` untouched.
- Existing row with an equal hash → `unchanged`, advancing `last_seen_at`,
  `last_seen_run_id`, `fetched_at`.
- Existing row with a different hash → `changed`, `revision_count + 1`,
  `last_changed_at = now()`.
- A NULL incoming hash against an already-hashed row raises instead of silently
  updating content under a stale hash.
- Insert races (`unique_violation`) retry the locked path up to 3 attempts.
  `created_at` and `first_seen_*` are never overwritten on conflict.

The hardening migration `20261230130000_lineage_hardening.sql` re-creates the function
with the version-prefix re-baseline, NULL-hash guard, id-ordered lock loop, and an ACL
that revokes EXECUTE from `public`, `anon`, and `authenticated`, granting only
`service_role`.

TypeScript keeps the existing legacy-transition-id lookup and encoded-length chunking,
and `runCronJob` threads the `/api/cron` lock token as `runId`, logging
`inserted`/`changed`/`unchanged` and `nonPersistedIds`. Failed or incomplete chunks
surface their canonical ids in `nonPersistedIds`; `RAW_JOB_LINEAGE_ENABLED` (default on;
`0`/`false`/`off`/`no` disables) falls back to the plain `raw_jobs` upsert with
`lineageEnabled: false`.

## Verification

- Unit/integration tests cover identical re-upserts preserving first-seen/created/
  revision, a substantive edit incrementing revision once, fetch-only changes not
  incrementing, legacy NULL-hash initialization, concurrent/duplicate calls not
  drifting, transition-ID and large-query chunking, simulated chunk failure remainder,
  identical cron selection, and the kill-switch path.
- Live smoke against the FAU rows: two runs returned `unchanged`, legacy rows got a
  hash with `revision_count 0` and `first_seen_basis legacy_baseline`, no revision
  storm.
- Live concurrency probe: two concurrent calls on a synthetic row produced
  `inserted` + `unchanged` (one row); two concurrent identical edits produced `changed`
  + `unchanged` with `revision_count = 1`; anon-key RPC execution was denied.

## Lesson

Preserve uncertainty explicitly (`legacy_baseline` + NULL) rather than backfilling an
approximate discovery time, and put hash comparison + row locking in one database
boundary. Versioning the hash and ACL-ing the RPC in the same migration make hash-format
migrations safe and keep lineage writes service-role-only.
