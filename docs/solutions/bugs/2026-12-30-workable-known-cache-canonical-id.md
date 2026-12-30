---
date: 2026-12-30
category: bugs
tags: [workable, cache, identity, ats-bridge, cron]
files:
  [
    src/lib/canonical-posting-id.ts,
    src/lib/ats-bridge.ts,
    src/lib/sources/ats/known-jobs.ts,
    src/lib/sources/ats/workable.ts,
    src/lib/__tests__/workable-known-jobs.test.ts,
  ]
---

# Workable known-job cache used incompatible IDs and refetched every job detail

## Symptom

The Workable detail-description cache (introduced to avoid redundant detail
requests) never hit for canonical production rows: every stored Workable job
still went through the per-job detail fetch on each source revisit, adding
unnecessary external requests, longer cron runs, and avoidable 429 exposure.

## Root cause

The identity formats differed at different layers:

1. `known-jobs.ts` loads an in-memory map keyed by `raw_jobs.id`.
2. Canonical live `raw_jobs.id` values have the form `workable_<40 hex>`,
   produced by `canonicalPostingId()` in `ats-bridge.ts`.
3. `workable.ts` called `getKnownWorkableDescription(id)` **before** the bridge
   canonicalized the posting; that local id is
   `<mode>_workable_<slug>_<shortcode>`.
4. The two strings cannot match for canonical rows. The regression test in
   `workable-known-jobs.test.ts` mocked database ids in the legacy
   `<mode>_workable_...` format, so it only proved legacy-string hits.

## Fix

- Moved `canonicalPostingId` verbatim into `src/lib/canonical-posting-id.ts`
  (imports only `node:crypto`), imported by both `ats-bridge.ts` (persistence)
  and `workable.ts` (cache lookup) — one implementation, no circular import.
- `workable.ts` now looks up
  `canonicalPostingId(c.ats, `${mode}_workable_${c.slug}\_${r.shortcode}`, r.url)`,
  the exact arguments the bridge hashes from the processed job.
- `known-jobs.ts` map stays keyed by canonical `raw_jobs.id` (query unchanged).
- Tests generate production-shaped canonical fixtures through the helper, cover
  the legacy-prefix path, and assert through real `fetchCompany` that one known
  - one unseen posting produces one list request and only the unseen detail
    request.

## Lesson

Cache keys and persisted identities must come from one shared helper, not from
parallel string formats; tests for caches should build fixtures through that
helper and include a bridge-level equality check.
