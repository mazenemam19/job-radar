---
date: 2026-12-30
category: features
tags: [student, attribution, filtering, admin, report, auditing]
files:
  [
    src/lib/quick-text-match.ts,
    src/lib/student-attribution-types.ts,
    src/lib/student-attribution.ts,
    src/lib/student-attribution-cohort.ts,
    src/lib/student-attribution-report.ts,
    src/lib/scoring.ts,
    src/lib/settings.ts,
    src/app/api/admin/student-attribution/route.ts,
    src/lib/__tests__/student-attribution.test.ts,
    src/lib/__tests__/student-attribution-report.test.ts,
    src/lib/__tests__/student-attribution-report-stages.test.ts,
    src/lib/__tests__/fixtures/student-attribution/cohort-41.json,
    src/lib/__tests__/fixtures/student-attribution/cohort-485.json,
    src/lib/__tests__/fixtures/student-attribution/profile-settings.json,
  ]
---

# Student matching: gate-level attribution and read-only report

## Problem

The aggregate `after_settings_filter` funnel hid why postings failed the non-Gemini
gates. In a 485-row location cohort, sequential failures were 451 required-quick, 4
quick-skill, 20 seniority, 3 exact-required, and 7 passes; a separate 41-row
`working_student` cohort failed overlapping gates at once (39/41 quick-skill, 11/41
title exclusions, 6/41 seniority). Those independent counts overlap and must never be
summed as if they were sequential outcomes. The evidence did not justify weakening any
frontend filter.

## Design

Instrumentation and reporting only — matching behavior, gate order, and the existing
`selectPreGeminiCandidates` selection stay unchanged.

- **Shared helpers** — `src/lib/quick-text-match.ts` holds the quick-text matching
  helpers imported by `dashboard-route.ts`; `scoring.ts` exports the whole-word matcher
  and `getMeaningfulKeywordMatches` (the boilerplate-window/breadth rule that
  `hasMeaningfulKeywordMatch` delegates to).
- **Per-job attribution** — `evaluateJobAttribution(job, settings, options?)` in
  `student-attribution.ts` returns:
  - `independentFailureMask` + `independentFailures` evaluated for every applicable
    gate;
  - `gates[]` with `applicable`/`passed`/`failed`/`matchedTerms`;
  - `firstFailure` in live short-circuit order
    (`quick_required → quick_skill → exact_seniority → title_exclusions →
    meaningful_required → blacklist → meaningful_skills → global_region`) or `null`
    when all pass (`passesPreGemini`);
  - top-level matched terms only from passing quick/meaningful gates, matched seniority
    levels, `descriptionEmpty`, location outcome (country/effective code/city/workplace,
    `isGermany`, `isTargetCountry`, profile-location gate), and student evidence from
    persisted `raw_jobs.employment_types` provenance
    (`tagged_working_student` / `other_employment_type` / `missing_employment_types`).
- **Cohort summaries** — `student-attribution-cohort.ts` keeps
  `independentFailureCounts` (per applicable gate) and `sequentialFirstFailureCounts`
  separate, with `sequentialReconcilesTotal` confirming the sequential partition adds
  up to the cohort size.
- **Report** — `student-attribution-report.ts` builds a reproducible, timestamped
  snapshot: `fetched → effective_fresh → resolved_de → location_stage → pre_gemini →
  gemini → scored_final`, with per-stage breakdowns by ATS type, source, country, student
  evidence, and employment-type set. `scoreJob` accepts an optional frozen `now` so
  saved reports do not drift when new jobs arrive. Gemini and scored-final stages stay
  `null` with `unknownReason` unless decisions are supplied. Report JSON excludes
  settings arrays, Gemini keys, and user/profile identifiers.
- **Read-only admin route** — `GET /api/admin/student-attribution` (`requireAdmin`)
  resolves `default_settings` through `resolveReportSettings` (same normalization as
  user settings) with `GERMANY_PILOT_SEARCH_PROFILE` and labels the report
  `germany_pilot_defaults`. The effective-date cutoff is applied in the SQL query
  (`date_unknown ? fetched_at : posted_at ?? fetched_at >= cutoff`) before
  `limit(2001)`, sliced to 2,000 with `query: { jobLimit, truncated }`. It makes no
  connector, Gemini, cron, email, RPC, or write calls.

## Verification

Frozen anonymized fixtures (`cohort-41.json`, `cohort-485.json`,
`profile-settings.json`) reproduce the 41-row independent-vs-sequential split (179
independent failures across 41 rows, sequential `quick_required` 41 / passed 0), the
485-row sequential reconciliation (`451 + 4 + 20 + 3 + 7 = 485`), equality with
`selectPreGeminiCandidates`, the `Vite` / `Vitest` / `Vitestro` whole-word edge cases,
frozen timestamps, null/unknown handling, and route tests for `requireAdmin`, the
fresh-cutoff `or(...)` query, `limit(2001)`, truncation metadata, DB-error 500, and the
disabled-modes no-query path.

## Lesson

Keep independent failure bitsets and sequential first-failure counts as separate
counter families, share gate helpers rather than duplicating regexes, and expose
diagnostics through a read-only path that freezes its snapshot and excludes private
settings and identifiers.
