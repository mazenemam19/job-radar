---
date: 2026-12-30
category: features
tags: [arbeitnow, evaluation, report, admin, gemini, cache, duplicates, cohort]
files:
  [
    src/lib/arbeitnow-evaluation-types.ts,
    src/lib/arbeitnow-evaluation-report-types.ts,
    src/lib/arbeitnow-evaluation-report.ts,
    src/lib/arbeitnow-evaluation-loader.ts,
    src/lib/arbeitnow-evaluation-query-metadata.ts,
    src/lib/arbeitnow-evaluation-reviews.ts,
    src/lib/arbeitnow-evaluation-gates.ts,
    src/lib/arbeitnow-evaluation-outcomes.ts,
    src/lib/arbeitnow-evaluation-evidence.ts,
    src/lib/arbeitnow-evaluation-enumeration.ts,
    src/lib/arbeitnow-evaluation-regions.ts,
    src/lib/arbeitnow-evaluation-duplicates.ts,
    src/lib/arbeitnow-evaluation-audit.ts,
    src/lib/arbeitnow-evaluation-summary.ts,
    src/lib/arbeitnow-evaluation-utils.ts,
    src/app/api/admin/arbeitnow-evaluation/route.ts,
    scripts/arbeitnow-evaluation-report.ts,
    src/lib/__tests__/arbeitnow-evaluation-report.test.ts,
    src/lib/__tests__/arbeitnow-evaluation-gates.test.ts,
    src/lib/__tests__/arbeitnow-evaluation-yield.test.ts,
    src/app/api/admin/arbeitnow-evaluation/route.test.ts,
    src/lib/__tests__/fixtures/arbeitnow-evaluation/build-report.ts,
    src/lib/__tests__/fixtures/arbeitnow-evaluation/fixture-query.ts,
    src/lib/__tests__/fixtures/arbeitnow-evaluation/fixture.ts,
  ]
---

# Arbeitnow frozen evaluation report tooling

## Problem

The Arbeitnow pilot needs a reusable, timestamped evaluation before the owner
decides whether to continue or stop expansion. The assessment must distinguish
raw volume from distinct DE/student value, preserve title/provider/body
employment-evidence distinctions, account for every matching gate through
pre-Gemini/Gemini/scored/displayed outcomes, use only already-cached Gemini
decisions, and identify conservative duplicate candidates without merging or
deleting rows. The approved 2–4 week evaluation cohort has not elapsed; the
tooling must not alter the connector, pagination, cadence, commercial terms, or
notification behavior.

## Delivery paths

Both paths share the read-only loader and report builder:

- **Admin route** `GET /api/admin/arbeitnow-evaluation`: `requireAdmin()` (403
  otherwise); accepts no window (trailing 28 days) or explicit
  `windowStart`/`windowEnd` (both required, explicit UTC zone `Z`/offset, valid
  ISO, start ≤ end; errors return 400). Resolves `default_settings` through
  `resolveReportSettings` for `germany_pilot_defaults`
  (`GERMANY_PILOT_SEARCH_PROFILE`) and `defaults_no_search_profile`
  (`EMPTY_SEARCH_PROFILE`), hashes the Germany prompt, loads data, and returns
  key-sorted JSON parsed from `serializeArbeitnowEvaluationReport`.
- **CLI** `scripts/arbeitnow-evaluation-report.ts`: loads `.env.local` or
  `ARBEITNOW_REPORT_ENV_FILE`, accepts strict paired flags `--window-start`,
  `--window-end`, `--labels` (unknown/duplicate/missing-value/unzoned arguments
  rejected), defaults to trailing 28 days, applies the same fallback Gemini
  prompt and scoring-weight normalization as `resolveReportSettings`, parses
  optional labels JSON (`[{ jobId, label }]` with allowed audit labels), and
  prints the same key-sorted JSON to stdout. It only selects from Supabase and
  never writes or calls connectors/Gemini.

The report header records the official API/terms references
(`https://www.arbeitnow.com/blog/job-board-api`,
`https://www.arbeitnow.com/terms`), `connectorModified: false`,
`paginationModified: false`, `commercialTermsModified: false`,
`notificationBehaviorModified: false`, and `readOnly { readOnly: true,
databaseWrites: 0, connectorFetches: 0, liveGeminiCalls: 0 }`.

## Window, query metadata, and loader

The report builder requires explicit UTC-zoned `generatedAt`, `windowStart`,
and `windowEnd` with start ≤ end, normalizes them to UTC ISO, and filters
Arbeitnow rows by `ats_type = 'arbeitnow'` with `fetched_at` inside the
inclusive `[windowStart, windowEnd]` window; later ingestion outside the window
is ignored. `snapshotAt` and `effectiveFreshAsOf` are `windowEnd`. Comparison
rows are non-Arbeitnow `raw_jobs` (`ats_type is null or ats_type != 'arbeitnow'`)
in the same fetched-at window.

The loader paginates `raw_jobs` selects in deterministic `fetched_at desc,
id asc` order with 1,000-row pages and a 5,000-row cap (fetches `limit + 1` to
detect truncation), separately for Arbeitnow jobs and comparison rows. Query
metadata records selected columns, filters (including enabled pipeline `modes`
from the primary profile), order, page size, job/comparison limits, loaded
counts, truncation flags, comparison `atsTypeNullIncluded: true`, and cached
Gemini review metadata (`table`, columns, `promptHash`, aggregation policy,
chunk size, chunks queried, rows loaded, 5,000-row limit, truncation, conflict
count, `selectsPrivateUserFields: false`). Loader errors return partial data
with metadata and an `error` string.

`raw_jobs.posted_at` is carried into job inputs as `posted_at ?? fetched_at`
with `posted_at_missing = (raw_jobs.posted_at === null)`, preserving
`date_unknown` and fallback provenance instead of fabricating a provider date.

## Cached Gemini decisions only

`arbeitnow-evaluation-reviews.ts` reads only `user_job_gemini_reviews` columns
`job_id`, `gemini_pass`, `gemini_reason`, and `prompt_hash` for the Germany-pilot
prompt hash:

- IDs are chunked by encoded length (5,600-character budget) and count (150 per
  chunk), then paged in 1,000-row pages with deterministic `job_id asc,
  gemini_pass asc` ordering and a 5,000-row cap;
- rows aggregate across all users: a job with both pass and fail is a conflict
  and is omitted while counted; a consistent job keeps the alphabetically first
  reason and explicit `{ pass, reviewed: true, reason }`;
- the query metadata carries the conflict count, row limit, and truncation flag.

The profile gate uses cached decisions only where every pre-Gemini job has one.
If no cache is available, the Gemini stage has `unknownReason:
cached_gemini_decisions_not_available` and `gemini_cached`/`scored`/`displayed`
stay null. If some jobs lack decisions, the reason is
`missing_cached_gemini_decisions:<n>` and those stages stay null; live Gemini is
never invoked.

## Gate accounting and SQL parity

Each profile (primary `germany_pilot_defaults` first, then
`defaults_no_search_profile`) reports stages in order:

`fetched_window → effective_fresh → after_workplace_filter →
after_employment_filter → after_source_country_filter → after_location_filter →
quick_text → after_settings_filter → after_global_mode → pre_gemini →
gemini_cached → scored → displayed`.

Each stage carries count, delta from previous stage, evidence/country/regional
breakdowns, and `unknownReason` for unavailable Gemini/scored stages. Enabled
pipeline modes (`pipeline_local`/`pipeline_global`) filter `effective_fresh`
and every downstream stage to match RPC `p_modes`; query metadata surfaces
`query.filters.modes`.

Pre-Gemini filters mirror the SQL RPC:

- workplace: empty selection passes; `unknown` workplace always passes;
- employment: empty selection passes; empty posting `employment_types` passes;
  otherwise any selected type must match;
- source country: empty exclusions pass; null `source_country_code` passes;
  excluded codes match case-insensitively;
- location: no profile locations pass; null `country_code` passes; preferred
  country resolves `UK` → `GB`; city match is exact case-insensitive trimmed
  equality (canonical city aliases are applied at ingestion/profile save and are
  not alias-matched by the report gate); `remote_countrywide` applies only to
  `remote`; `country_wide` applies only to `on_site`/`hybrid`; unknown
  workplace does not receive country-wide rescue;
- quick text uses `passesQuickTextCandidate` with required keywords (or expert
  skills) and expert+secondary skill terms; then `passesSettingsGate`, then
  `passesGlobalModeGate`.

Location-stage attribution uses `evaluateCohortAttribution`. Pre-Gemini
breakdowns include total, resolved-DE, unresolved-country, regional resolved-DE,
exclusive evidence categories, confirmed-DE student-compatible count and
distinct exact keys, confirmed-DE non-student, and broad internship/part-time.

Scoring uses `scoreJob(..., windowEndMs)`, keeps `total_score > 0`, and merges
through `mergeJobs`; displayed results apply the confirmed-location filter
(`country_code` truthy) when the profile pins locations.

## Evidence, regions, enumeration, and slugs

- **Slugs:** `extractArbeitnowSlug` takes the lowercased URL path's last
  segment; summary counts fetched rows, slug rows, unique slugs, duplicate slug
  rows/groups, missing slugs, unique canonical IDs, and records
  `slugSource: url_path_last_segment`.
- **Enumeration:** observation batches group normalized `fetched_at` timestamps
  with row counts; gaps are hours between consecutive batches; oldest/newest
  enumerated effective timestamps use `getEffectiveTimestamp` (`date_unknown` →
  `fetched_at`, otherwise `posted_at ?? fetched_at`), with oldest age relative to
  `windowEnd`.
- **Effective freshness:** applies enabled modes then
  `isEffectiveFresh` against `windowEnd`; `byDateBasis` counts `date_unknown`,
  `posted_at`, and `fetched_at_fallback` (`posted_at_missing`).
- **Employment evidence:** `evaluateArbeitnowJobEvidence` classifies stored
  `employment_types` + title/description through the shared employment-evidence
  classifier and local evidence, mapping to exclusive categories
  `title_explicit_student`, `provider_presumed_student` (provider metadata or
  stored-tag presumed), `uncertain_body_student`, `uncertain_assistant_student`,
  `broad_internship_part_time` (internship/part-time without confident student
  evidence), and `non_student_other`. It records by-category/source counts,
  signal counts, and distinctions for title-explicit, provider/stored-tag
  presumed, body-only uncertain, assistant uncertain, broad internship/part-time
  without confident evidence, broad internship/part-time any evidence, confident
  student roles, and no evidence, plus provenance.
- **Regions:** normalized country codes count `resolvedDe` (`DE`), unresolved
  (`null`), and other resolved countries, with `byCountry`. Erlangen–Nürnberg
  covers canonical cities `Erlangen`, `Nürnberg`, `Fürth`, `Buckenhof`
  (`canonicalCityForJob` via `canonicalizeCityName`) with resolved-DE,
  unresolved-country, and other-country regional counts plus per-canonical-city
  resolved-DE counts; both fetched and effective-fresh breakdowns are reported.
- **Unresolved country is never fabricated** from `source_country_code` or
  aggregator flags.

## Duplicates, audit, fractions, and decision summary

- **Distinct counts:** normalized employer, title, employer-title pair, and
  employer-title-canonical-city-key counts (folding ß/ı/ł/ø and diacritics),
  with eligible-row and missing company/title/city counts.
- **Exact duplicate candidates:** key = normalized company + normalized title +
  canonical city identity (`cityIdentityKey`). Internal groups have >1 Arbeitnow
  row; cross-source groups have ≥1 Arbeitnow and ≥1 comparison row. Groups carry
  both job lists, all sorted alternate links, primary employer-ATS presence/jobs
  (an ATS type that is non-null and not a board/non-employer type such as
  arbeitnow/remotive/remoteok/himalayas/weworkremotely/workingnomads/fau), and
  posted/fetched date inspection arrays. The note is
  `exact_key_candidate_only_not_confirmed_syndication`; policy records
  `fuzzyMerge: false`, `autoDelete: false`,
  `claimsAllSimilaritiesAreDuplicates: false`; the older 39 overlap is marked
  `lower_bound_snapshot_not_merge_target`. No row is merged or deleted, and
  primary ATS provenance plus alternate links are preserved.
- **Audit sample:** up to 50 jobs per source; labels are validated to allowed
  labels (`confirmed_student_title`, `confirmed_student_provider`,
  `uncertain_student_body`, `broad_internship_part_time`, `not_student`,
  `needs_review`) and in-window jobs, labeled jobs appear first sorted by id and
  the remainder by `fetched_at desc, id asc`. The sample item carries job
  identity, canonical city, country, effective freshness, evidence category,
  sorted employment types, and manual label; manual counts report confirmed,
  uncertain, broad, rejected, precision (`confirmed / (confirmed + rejected)`
  when decided > 0), and uncertain fraction (`uncertain / labeled` when labeled
  > 0).
- **Fractions:** each entry reports `count` and only denominators that actually
  contain the numerator: `ofFetched` for fetched-only metrics,
  `ofEffectiveFresh` for profile/effective-fresh subsets, `ofResolvedDe` for
  resolved-DE subsets, otherwise null (so raw volume cannot masquerade as a
  valid rate).
- **Decision summary:** primary profile's confirmed-DE student-compatible
  pre-Gemini candidates (resolved DE with confident student evidence) with
  raw/slug/exact-key counts and candidate list; uncertain-body count; non-student
  Germany/frontend pre-Gemini resolved-DE/non-student/broad-internship counts
  with `valueJustification: owner_decision_required`; owner decision required
  with options `continue`/`stop_expansion` and `automatedDecision: null`; older
  39 overlap lower-bound reference.

Serialization recursively sorts object keys (`serializeArbeitnowEvaluationReport`)
so route and CLI output are deterministic; arrays retain their defined order.

## Pre-cohort production probe and cohort gate

Read-only production probe for window `2026-12-01` → `2026-12-29`:

- 900 Arbeitnow `raw_jobs` from a single legacy batch
  (`2026-12-29T23:00:00.928Z`), 900 unique IDs/slugs, effective fresh 900 under
  the 30-day default;
- regions: DE 228, unresolved country 248, other 424; Erlangen–Nürnberg
  resolved-DE 4 (`Nürnberg: 4`);
- evidence: 29 title-explicit student, 3 body-only uncertain, 76 broad
  internship/part-time, 0 provider/stored-tag presumed, 792 none;
- `germany_pilot_defaults` gates: 900 fetched → 900 fresh → 900 workplace → 900
  employment → 900 source-country → 283 location → 11 quick → 4 settings → 4
  global → 4 pre-Gemini (resolved DE 1, unresolved 3); confirmed-DE
  student-compatible pre-Gemini 0; non-student DE pre-Gemini 1;
- cached Gemini reviews 0 for Arbeitnow IDs, leaving
  `gemini_cached`/`scored`/`displayed` null with
  `missing_cached_gemini_decisions:4`;
- distinct 476 employers, 846 titles, 796 exact keys (98 missing city);
  duplicate candidates 6 internal groups (12 rows) and 15 cross-source groups
  (15 Arbeitnow rows), with the 5,000-row comparison bound hit so overlap is a
  lower bound.

The 2–4 week predeclared evaluation cohort has not started/elapsed, so the
continue/stop gate is unmet and #186 remains open On Hold for owner decision.
No connector, pagination, cadence, terms, or notification changes ship with
this tooling.

## Verification

Tests cover window normalization/validation and frozen membership, query
metadata, cached-review aggregation/conflicts/chunking/pagination/caps, gate
order and mode filtering, workplace/employment/source-country/location SQL
parity (including UK→GB, country-wide/remote rules, unknown workplace), cached
Gemini missing/conflict/null stages, scoring/displayed filtering, effective
freshness/`posted_at_missing` provenance, evidence categories, regions/canonical
cities, enumeration gaps, exact duplicate groups/policy/provenance, audit
sample/labels/fractions, decision summary, key-sorted serialization, CLI strict
args/labels/fallback settings parity, and admin route auth/window/error/read-only
behavior. The read-only CLI was also exercised end-to-end against production
selects.

## Lesson

Evaluate a source on distinct confirmed value, not fetched volume: freeze the
UTC window and query metadata, keep provenance for every evidence and date
claim, use only explicitly cached Gemini decisions with omitted conflicts, and
represent duplicate findings as conservative exact-key candidates that preserve
all links and employer-ATS provenance. Gate expansion on a predeclared cohort
and an explicit owner decision rather than letting read-only tooling quietly
change connector or notification behavior.
