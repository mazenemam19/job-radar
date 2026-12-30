---
date: 2026-12-30
category: features
tags: [ingestion, student-jobs, source-curation, api-efficiency]
files:
  [
    scripts/curate-student-sources.ts,
    src/lib/student-source-curation.ts,
    src/lib/__tests__/student-source-curation.test.ts,
  ]
---

# Evidence-guided student-source curation reduces irrelevant cron work

## Problem

A broad shared catalog spends discovery calls on employers that have no demonstrated
relationship to the current student market. Fair cursor rotation gives every source a
turn, but it cannot express acquisition priority. At the same time, student-tag volume
alone is not a valid goal: the stored working-student cohort can contain non-technical
jobs, expired roles, description-boilerplate labels, and roles in ineligible locations.

A direct cohort analysis used current settings and the real gate implementation. Of 33
recent working-student rows, 30 came from Arbeitnow and all 33 failed required
frontend/web-text checks. Simply relaxing those gates would optimize for irrelevant
volume rather than suitable jobs.

## Approach

Use a reversible operator curation instead of another source adapter or an adaptive
scheduler. `scripts/curate-student-sources.ts` reads employers with
`working_student` evidence and includes the study-specific `Arbeitnow` and `FAU Jobs`
sources. `planStudentSourceCuration()` pure function:

- keeps only relevant active companies and soft-pauses other active companies;
- never activates a previously paused company;
- filters nullable and blank source-name evidence;
- aborts if more than 40 active sources would remain;
- exposes exact before/after counts for dry-run and repeated-plan idempotence checks.

Apply mode saves the affected company IDs in the operator temp directory before
changing `is_active`. Student evidence is paginated, the planned active set is revalidated under the existing
cron lock, and conditional updates return confirmed
IDs. A later failure restores only those confirmed IDs; a rollback failure preserves
the original cause, rollback cause, and backup path. Restore mode validates the flag
shapes and every UUID before the first write, then reuses that ID file to reactivate
only the companies paused by the operation. No job, company, profile, cache, or user
row is deleted and no current-table migration is required.

## Implementation boundaries

- Student-native defaults are limited to the explicitly relevant board sources, not an
  inference that every German or remote company is student-relevant.
- The selector works on source names already joined to catalog rows by the ingestion
  bridge. It does not infer relevance from headquarters country.
- The active set changes only during explicit operator application. Cron continues to
  load active companies through its existing dispatch path.
- No email, Gemini invocation, cache invalidation, dashboard write, or scheduled-state
  claim is part of curation. Its evidence concerns acquisition cost and source fit, not
  guaranteed suitable-job availability.

## Verification

The focused dry run computed **263 active companies → 23 active companies**, then after
application it showed **23 → 23 with zero additional pauses**. The paused-ID backup
contains 240 IDs and passed structural validation. The live catalog check confirmed
23 active rows.

A separately bounded, fetch-only run selected all 23 sources in one batch and returned
2,630 normalized rows in 51.299 seconds. Request telemetry reported:

- 136 initial calls, 0 retry calls and 0 HTTP 429 statuses;
- 23 company-list calls and 13 following-page calls;
- 100 detail calls, with no valid stored SmartRecruiters descriptions to reuse yet;
- one source error (HIVE HTTP 404) and one hydration warning.

The fetched rows are response stock, not first-discovered jobs. They included 91
working-student tagged rows. One carried matching JavaScript evidence, but the listing
itself explicitly requires regular on-site presence in Hannover. Its unknown-workplace
label is not proof of remote eligibility and it is not an Erlangen-compatible student
opportunity. Do not weaken truthful location handling to count it as a success.

Independent cache canaries separately showed Recurly returning six Workable jobs with
one list request, zero detail requests and six valid cache hits, and a small
SmartRecruiters source going from cold hydration to a warm visit with one list request
and zero detail requests. Those verify detail-request caching rather than source-set
relevance.

Focused planner tests cover evidence-based retention, no reactivation, and the
40-source safety cap. Nullable source evidence was added as a regression case after the
read-only dry run exposed the database's nullable source-name type.

## Consequences and rollback

All focused companies fit one standard batch instead of many rotating batches. This
improves refresh frequency for chosen sources and removes unrelated source-list
requests while retaining shared `raw_jobs` and all downstream matching semantics.
User-facing match counts do not automatically increase merely because sources are
focused: appropriate roles must exist, be recent enough, match role criteria, and be
geographically eligible.

Restore the unfocused catalog with:

```sh
pnpm exec ts-node -r tsconfig-paths/register --project tsconfig.scripts.json scripts/curate-student-sources.ts --restore <backup-file>
```

The HIVE source needs source-configuration attention based on its observed 404; its
retention in the focus set is evidence-based rather than a claim of current board
health.
