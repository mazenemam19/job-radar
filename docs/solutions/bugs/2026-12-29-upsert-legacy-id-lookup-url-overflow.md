---
date: 2026-12-29
category: bugs
tags: [cron, upsert, postgrest, himalayas, raw_jobs]
files:
  [
    src/lib/cron/upsert-raw-jobs.ts,
    src/lib/sources/ats/himalayas.ts,
    src/lib/__tests__/cron-upsert-raw-jobs.test.ts,
  ]
---

# Upsert legacy-ID lookup failed with `TypeError: fetch failed` on long provider ids

## Symptom

During the Himalayas connector (#151) live probe, `fetchHimalayas` fetched 100
jobs cleanly and `upsertRawJobs` returned one error:

```
Skipped raw-job upsert because the legacy ID lookup failed: TypeError: fetch failed
```

`raw_jobs` received 0 rows for the source.

## Root cause

`findExistingTransitionIds` in `src/lib/cron/upsert-raw-jobs.ts` looked up
historical provider-id spellings with PostgREST `.in("id", chunk)` using a
fixed 200-id chunk size. Himalayas' `guid` is a full URL (e.g.
`https://himalayas.app/companies/<company>/jobs/<slug>`), so the candidate ids
were ~97 characters each. 200 of them, URL-encoded, overflowed the request URL
that the Supabase client builds for the GET, and the fetch failed before any
SQL ran. A shorter-id source (200 × 23 chars) passed on the same code path.

## Evidence

- Direct probe: 200 × 23-char ids → OK; 200 × 97-char ids → `TypeError: fetch failed`.
- Live Himalayas run with full-URL ids: 0 upserted rows.
- After the fix: 0 upsert errors, 100 `raw_jobs` rows `source_name = Himalayas`,
  ids identical across runs, RPC pool visibility confirmed.

## Fix

1. `upsert-raw-jobs.ts`: `chunkLookupIds` now splits candidate ids by encoded
   length against a 5,600-char budget instead of a fixed count. Short ids keep
   the old few-round-trip behaviour; long ids stay under the PostgREST URL
   limit. Regression test covers 30 long legacy ids.
2. `himalayas.ts`: `sourceKey` derives a compact stable id from the guid URL
   (`companySlug_jobSlug` path segments; 16-hex sha256 fallback for non-URL
   guids), so new rows never carry URL-length provider ids.

## Lesson

Any provider whose identity is a URL needs a length-bounded source key before
it reaches `raw_jobs.id` / `.in()` lookups, and shared lookup helpers should
budget by encoded request size rather than a fixed row count.
