# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

### Added

- Focused student-source curation: `scripts/curate-student-sources.ts` keeps active
  the employers with stored working-student evidence plus the explicit study-focused
  boards (`Arbeitnow` and `FAU Jobs`), with a hard maximum of 40 active sources.
  The default dry run uses a pure, tested planner that avoids blank source names and
  never reactivates previously paused companies. Evidence loads are paginated rather
  than capped at 1,000 rows. Apply mode holds the existing cron lock while re-checking
  catalog drift and updating `is_active`, stores a recoverable ID backup before writes,
  and rolls back only database-confirmed pauses; original and rollback errors retain
  the backup path, and backup UUIDs plus restore/apply arguments are validated before
  writing. `--restore <backup-file>` reverses it without deleting any jobs,
  companies, or profiles. See
  `docs/solutions/features/2026-12-30-focused-student-acquisition.md`.
- Shadow scheduler policy calculators and observational evidence tooling
  (#187): migration `20261230160000_source_schedule_shadow_observations.sql`
  adds additive standalone `public.source_schedule_shadow_observations` keyed
  `run_id` (text PK) with `observed_at`, `policy_version`,
  `actual_selected_task_keys`, `hypothetical_selected_task_keys`,
  `hypothetical_core_task_keys`, `hypothetical_background_task_keys`,
  `core_deferred_count` and `max_due_lateness_ms` (nonnegative checks),
  `capacity_infeasible`, `due_core_count`, `due_background_count`,
  `selection_snapshot` (jsonb), and `created_at`, with indexes on
  `observed_at` and `(policy_version, observed_at)`; RLS is enabled with no
  policies, privileges are revoked from `public`/`anon`/`authenticated`, and
  `service_role` holds `select`/`insert`/`update`/`delete`; the header documents
  rollback via `drop table if exists public.source_schedule_shadow_observations`
  and independent disable via `SOURCE_SCHEDULE_SHADOW_ENABLED`. The migration is
  applied to production with live insert/select/delete and anon-denial smoke,
  and `database.types.ts` includes the table. Pure
  `src/lib/source-schedule-*.ts` modules implement the shadow-only
  `shadow-hybrid-v1` policy fixture: deterministic SHA-256 stagger (max 15
  minutes), rolling persisted-new yield per valid attempt and request over the
  last 20 valid samples (never response totals/counts or employer HQ), due/lane/
  cadence/health/paused/review classification, canonical active-catalog tasks
  preserving local/global pipeline modes, core and background comparators, and
  `selectShadowSchedule()` with 40 total slots (32 core + 8 reserved background),
  12h focus / 24h watch cadence targets, unused core slots spilling to background
  without exceeding 40, core demand never consuming the reserved exploration
  lane, background candidates limited to due, unpaused, non-review-held
  background-lane tasks (never-attempted FIFO by `created_at` then stable key,
  then eligibility/fairness/key), and capacity checks at 64 core slots/day
  (two runs/day) where explicit pins over 32/run or due core demand over 64/day
  surface `capacity_infeasible`, `core_deferred_count`, and
  `max_due_lateness_ms`. Transitions keep valid-empty/transient/hard/config/
  persistence-failure paths separate (empty is a completed valid sample;
  transient backoff 30m exponential capped 6h; hard failures enter
  `needs_review` at 2; low-relevance demotion only after 3 valid samples, with
  recovery to focus on `newCount > 0` while preserving explicit focus/watch;
  skipped/unstarted attempts do not advance fairness/cycle state). Every real
  cron run keeps the existing cursor-selected 40, HTTP work, upserts, cache,
  email, and `last_cron_at` unchanged; `fetchAllCompanyJobs` exposes
  `selectedTaskKeys`, and after `cron_logs_v2` insertion (before the email
  phase) `runner.ts` calls a bounded observational recorder at the run-start
  timestamp with a 295s deadline guard and 4s timeout. The recorder evaluates
  the hypothetical snapshot from pre-run state excluding the current `runId`
  attempts, independently of telemetry collection, loads states/attempts/catalog
  through paginated `.range` loops, inserts one observation row with the
  actual-vs-hypothetical comparison snapshot, never writes
  `source_schedule_state`, and isolates load/insert errors/throws/timeouts from
  the run. `SOURCE_SCHEDULE_SHADOW_ENABLED` (default on; `0`/`false`/`off`/`no`
  disables all shadow DB access). The read-only CLI
  `src/scripts/source-schedule-shadow-report.ts` (`--window-start`/`--window-end`
  required with explicit UTC zone, `--output`, `--dry-run`) freezes the UTC
  window (`generated_at` defaults to window end) and reports actual-vs-
  hypothetical comparisons/aggregates, demand, rotation coverage over actual
  selected task keys, and an evidence gate requiring ≥7 days, ≥1 complete
  active-catalog rotation, and ≥1 observation/comparison; the report always
  states `production_activation_authorized: false`,
  `production_scheduling_enabled: false`, and `evaluation_status: "on_hold"`.
  The selector-never-reads guard allowlist now permits
  `source_schedule_state` references only in baseline report modules/script,
  `source-schedule-shadow-store.ts`, the shadow report script, and generated
  types; selector entrypoints never import `source-schedule-*`
  except `runner.ts`'s observational recorder, and production scheduling never
  reads `source_schedule_state` or shadow observations. Production activation
  belongs to #189 and requires separate Kimi/owner approval; #187 remains open
  On Hold pending the C3 baseline plus one complete catalog rotation and seven
  days of shadow observations (production probe still 0
  `source_fetch_attempts` / 0 observed `raw_jobs` / 23,326 `legacy_baseline`).
  See
  `docs/solutions/features/2026-12-30-shadow-scheduler-policy-and-evidence-gate.md`.
- Arbeitnow frozen evaluation report tooling (#186): new pure
  `src/lib/arbeitnow-evaluation-*.ts` modules build a deterministic timestamped
  evaluation report with no migrations or connector changes; read-only admin
  route `GET /api/admin/arbeitnow-evaluation` (`requireAdmin`, explicit
  UTC-zoned `windowStart`/`windowEnd` or trailing 28 days, selects only,
  key-sorted JSON via `serializeArbeitnowEvaluationReport`) and CLI
  `scripts/arbeitnow-evaluation-report.ts` (strict whitelisted
  `--window-start`/`--window-end`/`--labels` args with duplicate/unknown/
  unzoned rejection, fallback Gemini prompt/scoring-weight parity, optional JSON
  audit labels, stdout JSON) share the loader/builder. The report freezes the
  inclusive UTC window on `raw_jobs.fetched_at` for `ats_type='arbeitnow'`,
  `snapshotAt`/`effectiveFreshAsOf = windowEnd`, full query metadata (columns,
  filters including enabled pipeline `modes`, order, 5,000-row job/comparison
  limits, truncation flags, comparison query including `ats_type is null`,
  cached review metadata), assumptions, and
  `readOnly { databaseWrites: 0, connectorFetches: 0, liveGeminiCalls: 0 }`.
  Content covers unique/fetched slugs from the URL last segment, observation
  batches/enumeration gaps/oldest enumerated age, effective freshness with
  `date_unknown`/`posted_at_missing` (`fetched_at_fallback`) provenance,
  employment evidence distinctions (title-explicit, provider/stored-tag
  presumed, body-only uncertain, uncertain assistant, broad
  internship/part-time without confident student evidence, none; shared
  classifier), resolved-DE/unresolved-country/other regions and
  Erlangen–Nürnberg canonical cities (`Erlangen`/`Nürnberg`/`Fürth`/
  `Buckenhof`), per-profile gate accounting through
  `fetched_window → effective_fresh → filters → quick_text → settings →
global_mode → pre_gemini → gemini_cached → scored → displayed` using
  SQL-exact workplace/employment/source-country/location semantics
  (case-insensitive trimmed city equality, UK→GB, unknown workplace/empty
  employment/null source country/unresolved country visible, canonical aliases
  applied at ingestion/profile save rather than report alias matching) plus
  enabled pipeline mode filtering, cached Gemini decisions only
  (`user_job_gemini_reviews` aggregated across users by `prompt_hash` with
  conflicts omitted/counted, encoded-length chunking, pagination, 5,000-row
  cap/truncation metadata; missing cached decisions leave
  Gemini/scored/displayed null with an explicit reason and never call live
  Gemini), scoring at `windowEnd` with a confirmed-location display filter,
  distinct employer/title/pair/exact-key counts, exact duplicate candidates
  only on normalized company + normalized title + canonical city identity
  preserving alternate links/primary employer-ATS provenance with no fuzzy
  merge/delete and the older 39 overlap marked lower-bound snapshot not merge
  target, audit sample up to 50 with optional manual labels/precision/
  uncertain fraction, valid-denominator-only fractions, and a decision summary
  requiring an owner continue/stop choice. Pre-cohort production probe (window
  `2026-12-01` → `2026-12-29`): 900 Arbeitnow rows from a single legacy batch,
  DE 228 / unresolved 248 / other 424, Erlangen–Nürnberg resolved-DE 4, evidence
  29 title-explicit / 3 body-only uncertain / 76 broad internship-part-time /
  0 provider presumed / 792 none, `germany_pilot_defaults` pre-Gemini 4
  (DE 1, unresolved 3), confirmed-DE student-compatible pre-Gemini 0,
  non-student DE 1, cached Gemini 0, duplicates 6 internal groups / 15
  cross-source groups at the 5,000-row comparison bound. The 2–4 week cohort
  gate is unmet and #186 remains open On Hold for owner decision;
  connector/pagination/cadence/terms/notification behavior unchanged. See
  `docs/solutions/features/2026-12-30-arbeitnow-evaluation-tooling.md`.
- C3 source schedule state schema and frozen baseline reports (#184): additive
  standalone `public.source_schedule_state` keyed `(company_id, mode)`
  (migration `20261230150000_source_schedule_state.sql`) records next eligible/
  due class (`due`/`not_due`/`deferred`/`paused`/`manual_override`/`unknown`),
  manual overrides (`force_due`/`defer`/`pause`/`clear` with until/reason/
  set_at), last selected/started/completed/success timestamps, independent
  nonnegative transient/hard/low-relevance counters, review state
  (`unreviewed`/`watch`/`needs_review`/`reviewed`), fairness cycle key,
  schedule score and jsonb explanation, future policy fields
  (`policy_version`, `cadence_class`, `priority_class`, `paused_until`), with
  indexes on `(due_class, next_eligible_at)` and `review_state`; RLS is enabled
  with no policies, revoked from `public`/`anon`/`authenticated`, and
  `select`/`insert`/`update` granted to `service_role`. Hardening
  `20261230155000_source_schedule_state_hardening.sql` adds an `updated_at`
  touch trigger and explicit `service_role` delete grant. C3 never reads or
  writes the table for selection/ingestion:
  `schedule-state-selector-never-reads.test.ts` statically scans every
  non-test `src` file allowing `source_schedule_state` references only in
  baseline report modules, guards selector files against baseline-report
  imports, verifies `loadDispatchCursorFromDB` touches only `app_config`, and
  proves `buildScheduledTasks`/`sortAndRotateTasks`/`recordDispatchCursor`/
  `fetchAllCompanyJobs` keep catalog order, cursor rotation, bounded batch
  selection, and zero DB access to the table. Frozen baseline report modules
  `source-baseline-*.ts` and read-only CLI
  `src/scripts/source-baseline-report.ts` (`--window-start`/`--window-end`
  required with explicit UTC zone, `--dry-run` query plan, `--output` exact
  JSON) freeze the UTC window, exact queries/SQL literals, `generatedAt`
  (default `window.end`), input SHA-256 digest with immutable/mutable field
  metadata and reproducibility note, legacy-baseline exclusion
  (`first_seen_basis='observed'` plus non-null `first_seen_at`; legacy rows
  never counted new even when marked or referenced), request counts/
  reconciliation, confirmed new DE/student/DE-student facets, first-seen
  latency distributions with bucket/exclusion counts, last-attempt age/
  empty/error cohorts and streaks, per-source cursor-rotation coverage
  reconstructed from the current active catalog including first-run cyclic
  start inference and canonical end→start wrap detection (mid-rotation start
  and skipped mid-batch tasks handled without false rotations), new-source
  cohort/background discoveries, catalog gap/orphan insights, historical
  33-run snapshot context (47,375 repeated response rows, never causal
  baseline), and `evidenceGate` requiring ≥14 days and ≥4 complete rotations.
  Production probe at merge: `source_fetch_attempts` 0 rows/runs, `raw_jobs`
  0 observed / 23,326 `legacy_baseline`, so the evidence gate is unmet and #184
  remains open On Hold; C3 selection/upsert/cache/email behavior unchanged, no
  package script added, and migration headers document rollback (`drop table`;
  drop trigger/function/revoke delete). See
  `docs/solutions/features/2026-12-30-schedule-state-baseline-reports.md`.
- Canonical city identity, structured Greenhouse location parsing, and location
  repair backfill (#181): `country-data.ts` adds reviewed
  `CANONICAL_CITY_ALIASES` and `ALIAS_CITY_COUNTRIES` and unifies canonical
  display identities (`Nuremberg`/`Nürnberg` → `Nürnberg`,
  `München`/`Munich` → `Munich`, `Köln`/`Cologne` → `Cologne`,
  `Bangalore`/`Bengaluru` → `Bengaluru`, `São Paulo` variants, etc.); new
  `city-normalization.ts` (`canonicalizeCityName`, alias-aware
  `cityIdentityKey` whose unknown-city keys preserve diacritics so `Münster` ≠
  `Munster`, and `resolveKnownCityCountry`) resolves reviewed aliases without
  guessing unknown places. `job-normalization.ts` emits canonical cities and
  parses strict six-field Greenhouse pipe records
  (`office | street | postal | locality | country | region`) only with
  single-record address evidence, plausible letter-leading postals,
  locality/country consistency, and a resolvable structured country, taking
  city from locality and country from structured country while preserving raw
  `location`/`source_location`; malformed or `;` multi-location pipe records
  return city null while preserving country/text fallback, and bare polluted
  labels like `DE Fürth 320` remain unresolved. `search-profile.ts`
  canonicalizes saved profile cities and dedupes by identity;
  `search-profile-match.ts` and `student-attribution.ts` compare canonical city
  identities, so existing SQL equality semantics match both sides without a
  migration or SQL alias list. `location-repair.ts` plans idempotent repairs
  using the real normalizer (full structured repair for structured Greenhouse
  rows; alias-only city canonicalization preserving stored country fields
  otherwise; unresolved-country rows untouched), and
  `scripts/backfill-city-normalization.ts`
  (`pnpm run backfill-city-normalization`) scans in id-ordered batches,
  defaults to dry run with country/city transition reports and before/after
  samples, requires `--apply` to write, and preserves canonical posting IDs.
  Production backfill applied: scanned 23,326; affected 788; unchanged 22,538;
  immediate post-apply dry-run affected 0; `city='Nürnberg'` 20 and
  `city='Nuremberg'` 0, the structured Fürth row repaired, unresolved-country
  rows untouched with no fabricated Germany assignments. Unresolved-country
  review semantics and `workplace_type='unknown'` behavior are unchanged. See
  `docs/solutions/features/2026-12-30-city-identity-structured-greenhouse-location.md`.
- Source fetch attempt facts, request telemetry, and read-only yield report (#183):
  migrations `20261230140000_source_fetch_attempts.sql` and hardening
  `20261230145000_source_fetch_attempts_hardening.sql` add
  `public.source_fetch_attempts` keyed `(run_id, company_id, mode)` (exactly one
  immutable fact per selected company×mode task per run) plus nullable
  `cron_logs_v2.run_id`. Each fact records trigger/identity, state
  (`selected`/`skipped`/`succeeded`/`empty`/`failed`/`persist-failed`), selected/started/
  completed timestamps, duration, error class/message, cooldown/budget flags, provider
  raw/normalized/valid-empty counts, actual request counters (attempts, initial, retry,
  retry-after-429, list/page/detail, cache-hit detail, duration, status-class counts),
  persistence counts (`persisted`, `upsert_failure`, lineage enabled, `new`/`changed`/
  `unchanged`), new DE/student/DE-student facets, partial-persist flag, `new_job_ids`,
  and `unpersisted_job_ids`; check constraints enforce state/valid-empty, request-count
  parity (`request_attempts = initial + retry = list + page + detail`), retry-429,
  unpersisted-parity, new-id parity, facet bounds, partial-persist, and lineage
  reconciliation (`new + changed + unchanged = persisted`). RLS is enabled with no
  policies and only `service_role` holds `select`/`insert` (revoked from `public`,
  `anon`, `authenticated`). `runner.ts` threads the existing lock-token `runId` and
  trigger through fetch task tracking, writes `cron_logs_v2.run_id`, logs measured
  telemetry overhead, and returns optional `source_attempt_telemetry`.
  `source-fetch-attempts.ts`/`-persistence.ts`/`-run.ts` settle states (valid empty is
  `empty` with `valid_empty_count = 1`, never failure/abort; abort is `failed` with
  `error_class = aborted`; budget-skipped tasks have null started/duration and
  `budget_exceeded = true`), reconcile persisted outcomes through
  `upsertRawJobsWithOutcomes` (`inputIdToResolvedId` for legacy resolved IDs, cross-chunk
  duplicate outcomes preferring `inserted` over `changed` over `unchanged`, a shared
  canonical posting counted new once, provider success with partial upsert failure marked
  `persist-failed`/`partial_persist` with unpersisted remainders excluded from new yield,
  and lineage-disabled legacy rows kept `lineage_enabled = false` without fabricated
  facets), and compute DE/student/DE-student facets from persisted inserted rows using the
  existing student-evidence classifier with no live Gemini or per-user filtering.
  `request-telemetry.ts` scopes an `AsyncLocalStorage` collector per company×mode task
  and instruments shared `safeFetch` plus Workable's separate wrapper, counting actual
  attempts (initial + 429 retries), request kinds (`list`, `page` via page/cursor/
  `offset > 0` URL classification, `detail` via SmartRecruiters/BambooHR/Workable URL
  shapes, plus explicit Workable kinds), status classes
  (`2xx`/`3xx`/`4xx`/`5xx`/`429`/`network`/`aborted`), and cache-hit detail counts for
  Workable known descriptions and reused SmartRecruiters descriptions. `ats-bridge.ts`
  exposes `rawCount` while response `fetched` stays response volume. The frozen read-only
  report builder `source-fetch-telemetry-report*.ts` computes rolling 7/28-day windows
  relative to a snapshot, new relevant yield per attempt/request, last attempt, trailing
  empty/error streaks, duration, and provider-posted-to-first-seen latency from
  `raw_jobs` facts, and `GET /api/admin/source-yield` (`requireAdmin`) serves it read-only
  by paginating all attempts in the 28-day window with deterministic ordering
  (`selected_at desc, run_id, company_id, mode`) and
  `query: { pageSize, attemptsLoaded, truncated: false }`. `SOURCE_FETCH_TELEMETRY_ENABLED`
  (default on; `0`/`false`/`off`/`no` disables) turns collection off, telemetry failures
  are caught and surfaced as warnings without breaking scraping, cursor task identity and
  order are unchanged, and no dashboard load creates an ATS request or consumes
  scheduler/ranking state. Migration headers document rollback (drop the standalone table;
  `cron_logs_v2.run_id` may remain or be dropped). See
  `docs/solutions/features/2026-12-30-source-fetch-attempt-telemetry.md`.
- SmartRecruiters fresh-description reuse with bounded hydration budgets (#185):
  migration `20261230135000_add_smartrecruiters_description_hydrated_at.sql` adds nullable
  `raw_jobs.description_hydrated_at`, advanced only after a 2xx detail response yields
  validated nonempty `JobAdSection` text and preserved on reuse, failure, and blank
  outcomes. `smart-recruiters-detail.ts` validates detail refs under
  `https://api.smartrecruiters.com/v1/companies/` (rejecting other origins as `schema`
  without a request), parses strict `{ title, text }` sections in priority order
  (jobDescription → qualifications → additionalInformation → companyDescription), strips
  HTML, and classifies detail failures as `network`/`http`/`json`/`schema`/`blank`.
  `smart-recruiters-hydration.ts` and `known-jobs.ts` reuse a stored description only
  while nonblank with `description_hydrated_at` parsing to a non-future age under 7 days
  (exact 7-day boundary, future, expired, null/invalid age, blank, unseen, and
  failed-hydration entries hydrate), rebuild raw input from current list metadata before
  `processJobs`, order due jobs unseen/blank newest-first by `releasedDate` then expired
  oldest-first by hydration timestamp (provider-id tiebreak), cap detail requests at
  `min(listed, 100)` per company and 100 per run with concurrency 5 and 500 ms inter-batch
  pacing, preserve prior nonblank text as explicit stale fallback or defer the posting,
  and never replace known text with blank output. Known state loads from `raw_jobs` in
  1,000-row pages ordered by id and keyed by canonical `raw_jobs.id`
  (`smartRecruitersDescriptionKey` via `canonicalPostingId`); a failed page clears the
  cache so the run fails safe by hydrating. `runner.ts` resets the per-run detail budget,
  flushes `description_hydrated_at` only for upsert-confirmed persisted IDs
  (`upsertRawJobsWithOutcomes` outcome IDs when lineage is enabled, otherwise fetched
  minus `nonPersistedIds`; pending entries outside that set are dropped), chunks `.in()`
  updates by 5,600 encoded characters, and appends non-throwing flush errors to the run's
  `errors` while retaining failed chunks for retry; `/api/admin/test-ats` resets the
  per-caller budget before fetching. Rollback `SMARTRECRUITERS_REUSE_DISABLED`
  (`1`/`true`/`on`/`yes`) disables reuse skipping while preserving parsing, timestamps,
  stale fallback, and nonblank safeguards. Warnings carry `listed`/`hydrated`/
  `staleFallback`/`failed`/`deferred`/`blankInvalid`/`cacheReused`/`budgetDeferred`/
  `detailRequests`/`due`/`dueNew`/`dueStale`/`ageStarved` plus per-reason counts. Lendi
  canary: cold run 1 list + 70 detail requests; immediate revisit 1 list + 0 detail
  requests with `cacheReused = 70`. See
  `docs/solutions/features/2026-12-30-smartrecruiters-hydration-pagination.md`.
- SmartRecruiters guarded full-board pagination (#188): `smart-recruiters-detail.ts` and
  `smart-recruiters.ts` walk `GET https://api.smartrecruiters.com/v1/companies/{slug}/postings`
  with explicit `limit=100` and advancing `offset`, strictly validate numeric
  `totalFound`/`limit`/`offset` and `content` entries, advance by the server-confirmed
  page length (never the requested limit), dedupe provider IDs, track unique `listed` vs
  raw `returned`, and cap the walk at 100 pages (10,000 postings). Walk states
  `complete`/`deferred`/`partial` with reason surface through warnings alongside
  `listed`/`returned`/`total`/`pages`/`state`/`reason` and hydration
  `detailRequests`/`due`/`dueNew`/`dueStale`/`ageStarved`; aborts on malformed page,
  empty page before `totalFound`, non-advancing/mismatched cursor, changing `totalFound`,
  page overshoot, duplicate/no-progress page, abort/deadline, or page cap return
  `ok:false` with `jobs: []`, no hydration, and known data untouched, keeping enumeration
  failure distinct from hydration failure. Request cost stays `P + N + S + F` (list pages
  plus new/blank, due stale, and retry/failure details bounded by the #185 budgets).
  Rollback `SMARTRECRUITERS_PAGING_DISABLED` (`1`/`true`/`on`/`yes`, parsed at call time)
  stops after page one (`state=deferred reason=paging-disabled` when more pages exist)
  while preserving parsing, reuse, timestamps, stale fallback, and hydration budgets. List
  metadata maps `typeOfEmployment.id/label` and `location.remote/hybrid` with focused
  fixtures (freshness stays based only on `description_hydrated_at`, not these metadata
  fields); C2 cache-hit detail telemetry for
  reused fresh descriptions is preserved. Lendi canary 1 list + 70 detail requests;
  Ramboll canary 12 list + 100 detail requests, `rawCount = 1150`, `jobs = 100`,
  `deferred = 1050`, `budgetDeferred = 1050`, walk warning
  `listed=1150 returned=1150 total=1150 pages=12 state=complete`. See
  `docs/solutions/features/2026-12-30-smartrecruiters-hydration-pagination.md`.
- Employment evidence sources and working-student confidence (#179):
  `src/lib/employment-vocabulary.ts` and `src/lib/employment-evidence.ts` split evidence
  into provider metadata, title/role-heading (title plus validated markdown/HTML headings
  and `Position`/`Role`/`Job Title`/`Title`/`Stellenbezeichnung`/`Berufsbezeichnung`
  labels in the first 12 lines; max 90 characters, no sentence/clause headings,
  non-role heading words rejected, accepted headings stripped from the body source), and
  body-only claims. The table-driven vocabulary covers `Werkstudent` forms,
  `Werkstudentenstelle`/`Werkstudententätigkeit`, `Werkstudierende:r`, `working student`/
  `working-student`/`working_student`, `Workingstudent`, `student worker`, and
  `student employee`, plus uncertain assistant vocabulary (`studentische`/
  `wissenschaftliche Hilfskraft`, combined slash/oder form, `HiWi`). Evidence categories
  are `provider_metadata_confirmed`, `title_or_heading_confirmed`,
  `stored_tag_provider_presumed`, `body_only_uncertain`, `assistant_role_uncertain`, and
  `none`; only provider metadata or title/heading evidence is confident and tags
  `working_student` (existing stored tags with no local signal are reported honestly as
  `stored_tag_provider_presumed`), body-only mentions are recorded as uncertain and never
  promote a generic junior role, assistant roles stay untagged unless contract status is
  explicit, multi-label alternatives like `Werkstudent:in / Praktikant:in` yield both
  `working_student` and `internship`, and generic Teilzeit, mandatory/full-time
  `Praktikum`, or Praktikum alone do not become working-student evidence.
  `job-normalization.ts` `inferEmploymentTypes(providerMetadata?, title?, description?)`
  delegates to the classifier; `student-attribution*.ts` expose `workingStudentEvidence`
  on snapshots, `byWorkingStudentEvidence`, `workingStudentConfidentCohort`, and
  `studentConfidenceEvidence` (`employment-evidence.classifyStoredEmploymentEvidence`) in
  the reproducible report. Idempotent `scripts/backfill-employment-evidence.ts` (package
  script `pnpm run backfill-employment-evidence`) reuses the same classifier, defaults to
  dry run, requires `--apply` to write reconciled `employment_types`, skips rows with
  unrecognized employment-type values (`skippedUnknown`), and prints per-category counts
  and samples with no duplicated SQL term list. Read-only precision audit (no DB writes):
  50 of 190 stored tagged rows sampled → 47 title/heading-confirmed (94%), 3 body-only
  uncertain real false positives; recent 500-row scan → 16 title/heading-confirmed, 1
  body-only uncertain, 3 assistant-role FAU rows kept untagged. Required/skill/scoring/
  Gemini/seniority/location outcomes are unchanged. See
  `docs/solutions/features/2026-12-30-employment-evidence.md`.
- FAU Jobs connector (#166, single-employer feed source): `src/lib/sources/ats/fau.ts`
  makes one bounded pull of Friedrich-Alexander-Universität Erlangen-Nürnberg's public
  jobs RSS feed (`GET https://www.jobs.fau.de/jobs/feed/`, WordPress RSS 2.0, ~32 items,
  no pagination, 2 MB response cap) with linear non-backtracking item/tag scans,
  CDATA/entity decoding and malformed-entry guards. Feed-only by recorded decision: items
  carry only title, link, guid, and pubDate (company "FAU", `source_name` "FAU Jobs",
  location empty → "Unknown location", empty description, no workplace/employment/salary
  guess, no HTML detail-page fetch or anti-bot bypass; older feed items included,
  matching is title-only). Compact id `${mode}_fau_${slug}` from the `/jobs/<slug>` path
  segment with a 16-hex sha256 fallback; registration in `ats-bridge.ts`,
  `ATSType`/`VALID_ATS`, `ats-utils.ts`, and idempotent catalog migration
  `20261230100000_add_fau_jobs_source.sql` (`ats_companies_ats_check` extended with
  `fau`, FAU Jobs catalog row Germany / DE flag / global pipeline).
- Student matching gate attribution and read-only report (#177):
  `src/lib/quick-text-match.ts` shares the existing quick-text helpers (imported by
  `dashboard-route.ts`), while `student-attribution-types.ts`, `student-attribution.ts`,
  `student-attribution-cohort.ts`, and `student-attribution-report.ts` expose a pure
  `evaluateJobAttribution(job, settings, options?)` API over the existing gates without
  changing matching or gate order — independent failure bitset plus per-gate evaluations
  with meaningful matched terms (`getMeaningfulKeywordMatches` in `scoring.ts`, whole-word
  helper shared), first sequential failure (`quick_required → quick_skill →
exact_seniority → title_exclusions → meaningful_required → blacklist →
meaningful_skills → global_region`), location/student-evidence outcomes, cohort
  summaries keeping independent and sequential counters separate
  (`sequentialReconcilesTotal`), and a reproducible timestamped report (`fetched →
effective_fresh → resolved_de → location_stage → pre_gemini → gemini → scored_final`,
  aggregated by ATS/source/country/student evidence/employment types; Gemini and
  scored-final stages are null with `unknownReason` unless decisions are supplied;
  settings arrays/keys/user identifiers excluded). Admin-only read-only
  `GET /api/admin/student-attribution` (`requireAdmin`) runs the report against
  `default_settings` via `resolveReportSettings` (`settings.ts`) with
  `GERMANY_PILOT_SEARCH_PROFILE`, labeled `germany_pilot_defaults`; the effective-date
  fresh cutoff is applied in SQL before a `limit(2001)` read, sliced to 2,000 with
  `query: { jobLimit, truncated }`, and no connector/Gemini/cron/email calls or writes
  occur.
- Raw-job acquisition lineage (#182): additive `raw_jobs` columns from migration
  `20261230110000_raw_job_acquisition_lineage.sql` — nullable `first_seen_at` +
  `first_seen_basis` (`observed` ↔ non-null `first_seen_at`, `legacy_baseline` ↔ NULL,
  constraint-enforced), `last_seen_at`, `last_seen_run_id`, `content_hash`,
  `revision_count` (default 0), `last_changed_at` — with pre-lineage rows kept honest
  (`first_seen_at` NULL / `legacy_baseline`, `last_seen_at = coalesce(fetched_at,
created_at)`, `content_hash` NULL). Atomic `public.jr_upsert_raw_jobs(p_rows jsonb,
p_run_id text)` RPC (hardening migration `20261230130000_lineage_hardening.sql`;
  EXECUTE only for `service_role`, lock loop ordered by id, NULL-hash guard,
  version-prefix re-baseline) returns per-row `inserted`/`changed`/`unchanged` outcomes
  and preserves `created_at`/`first_seen_*` on conflicts. `src/lib/cron/raw-job-lineage.ts`
  computes `v1:<sha256>` over normalized substantive content (excluding observation
  timestamps/run ids/counters and `date_unknown` fallback dates; resolved
  work-authorization status shared with the writer); `upsertRawJobsWithOutcomes` chunks
  by 500, threads `runId` from the `/api/cron` lock token through `runCronJob`, reports
  `nonPersistedIds` for failed/skipped chunks, and keeps `upsertRawJobs` returning
  errors; kill switch `RAW_JOB_LINEAGE_ENABLED` (default on; `0`/`false`/`off`/`no`
  disables) falls back to the plain `raw_jobs` upsert with `lineageEnabled: false`.
- `pnpm gen:types` / `pnpm check:db-types` (`scripts/gen-db-types.mjs`) — regenerate
  `src/lib/database.types.ts` from the live Supabase schema using a personal-access
  token from `.env.local`. The write-free `--check` mode is wired into
  `.husky/pre-push`, so a schema change made outside this repo (dashboard SQL editor or
  a hand-run migration) can no longer leave the committed types silently behind; on
  drift the push is blocked with the exact fix command, and an expired token says so
  and points at the dashboard tokens page. Deliberately not a CI job — the token never
  leaves `.env.local`.
- Lint-enforced layer boundaries: `eslint.config.mjs` `no-restricted-imports` rules pin
  the client/components → server-module import direction, and server-only modules
  (`supabase/admin.ts`, `email.ts`, cron internals) declare `import "server-only"`, so
  an accidental browser-bound import fails the build instead of review.
- `pnpm lint` added as a CI step (`e2e.yml`, ahead of vitest and the Playwright suite).
- Per-user source-country visibility and localization (#81): `search_profile.source_country_exclusions` (ISO codes, default allow-all), `raw_jobs.source_country_code` carrying the employer's ATS-source country (derived from the catalog flag, backfilled via the `source_name = ats_companies.name` join), a new `after_source_country` RPC stage applied **before** the 2,000-row candidate cap with an `after_source_country_filter` funnel counter, Settings country toggles derived from the active company catalog (`GET /api/settings` → `source_countries`), and dashboard tabs grouped by the user's target countries ("🇩🇪 Germany" / "🌐 Elsewhere"; legacy pipeline-mode grouping without targets).
- `pnpm run backfill-country-codes` (`scripts/backfill-null-country-codes.ts`) — idempotent, dry-run-capable two-pass backfill: re-normalizes NULL-`country_code` rows and re-normalizes rows carrying US-state-collision stamps (the old bare-token branch mis-stamped "San Francisco, CA" as Canada), using the real normalizer so no SQL list can diverge from it.
- AGENTS.md: the per-ticket work process and rule 5 — docs + CHANGELOG updates are the final step after verifying and merging code (#133).
- Job-alert email with per-job content (#138): after each cron run, eligible users receive their **pre-Gemini candidate set** — the dashboard's exact pipeline minus the AI-filter stage (`selectPreGeminiCandidates` extracted from `buildFeed`, so email and feed cannot disagree for non-AI reasons), scored with skill chips and score rings, confirmed-only (the dashboard's "Location needs review" split), capped at top 10 with "+K more in your feed", labeled "before your AI filter", with a review-cache annotation (`user_job_gemini_reviews` decisions at zero Gemini cost) and a no-key setup note. At-most-once per job per user via the new `user_emailed_job_candidates` table (migration `20261208300000`, `supabase db push`), deduped by canonical posting identity shared with `mergeJobs`. Settings resolve through the new `resolveUserSettingsForBackground` (admin client) because the request-scoped resolver returns nothing in cron; the email phase carries a deadline so late users are skipped instead of overrunning `maxDuration`. (The generic "scan complete" empty-set fallback that shipped with #138 was removed by #153 — see the Changed entry below.)
- Remotive job-board connector (#70, first of the epic's connectors): board-level fetch of the documented public feed (`GET https://remotive.com/api/remote-jobs`) through the existing ATS intake path — fetcher module + `ats-bridge` dispatch + idempotent catalog row (migration `20261208400000`, `supabase db push`, which also extends the legacy `ats_companies_ats_check` constraint, keeping its live `jazzhr` value). Per-listing company becomes the job's company while `source_name` stays "Remotive" and the stored URL links back — the feed's terms requirements; its documented rate policy (max 4/day) is recorded in the module header and is comfortably inside the cron's twice-daily fetch. Known limits documented: the public feed exposes the source's free-tier window (~15 listings/request), lags ~24h by design, and multi-region restrictions pin to their longest matching country.
- RemoteOK job-board connector (#150, second connector on the validated path): board-level fetch of the public feed (`GET https://remoteok.com/api`) — the feed's leading legal-notice element is filtered out before processing, listings map position/company/location/description (+ `Tags:` line)/url/date, `workplaceType` is remote, and region-string locations go through the existing normalizer. Source terms honoured: listing URL stored for link-back, `source_name` stays "RemoteOK", logos not ingested; notice states no numeric rate limit (twice-daily cron is conservative), ~100-listing free-feed window documented in the module header. Fetcher + `ats-bridge` registration + `VALID_ATS` entry + idempotent catalog row (migration `20261229000000`, `supabase db push` extending `ats_companies_ats_check` while preserving `jazzhr` and `remotive`).
- Himalayas job-board connector (#151, third connector on the validated path): board-level fetch of the documented public API (`GET https://himalayas.app/jobs/api`, official `Himalayas-App/remote-jobs-api` docs) — cursor walk bounded to 5 pages (the 100 newest-updated listings) with 300 ms pacing between pages, dedupe by `guid`, expired listings dropped (`expiryDate`), `applicationLink` stored verbatim (incl. `utm_source=api`) for every Apply action as the terms require, `source_name` stays "Himalayas", logos not ingested. Listings use a compact slug-derived id (`companySlug_jobSlug` from the guid path; hashed fallback for non-URL guids). Fetcher + `ats-bridge` registration + `VALID_ATS` entry + idempotent catalog row (migration `20261229100000`, `supabase db push` extending `ats_companies_ats_check` while preserving `jazzhr`, `remotive`, and `remoteok`). Also fixed the shared legacy-ID lookup in `upsert-raw-jobs.ts`: candidate ids are now chunked by encoded length (5,600-char budget) instead of a fixed count, so long provider ids no longer overflow the PostgREST GET URL and abort the upsert (found via the Himalayas live probe).
- Arbeitnow job-board connector (#160, fourth connector on the validated path): board-level fetch of the free public API (`GET https://www.arbeitnow.com/api/job-board-api`, no key; terms require link-back/no abuse) — bounded 3-page walk (300/page, newest 900 listings, 300 ms pacing), dedupe by slug (fallback url), malformed-entry guard, compact slug-based ids (16-hex sha256 fallback), mapping through `processJobs` (company_name → company, location, url verbatim, created_at unix seconds, stripped description + `Tags:` line, joined job_types → employmentTypes, remote flag only when `remote === true`), newest-3-pages (up to 900 listings) coverage caveat documented. Fetcher + `ats-bridge` registration + `VALID_ATS` entry + idempotent board catalog row (migration `20261229200000`, `supabase db push`, extending `ats_companies_ats_check` while preserving `jazzhr`, `remotive`, `remoteok`, `himalayas`), with follow-up migration `20261229210000` correcting the catalog row to the Worldwide/🌍 board convention (no DE source-country stamp on board jobs).
- WeWorkRemotely job-board connector (#164, fifth connector on the validated path): board-level fetch of the public all-jobs RSS feed (`GET https://weworkremotely.com/remote-jobs.rss`, no key, ~100 items, TTL 60) — single bounded pull with a 2 MB response cap and linear non-backtracking item/tag scans (no new XML dependency) plus CDATA/entity decoding, malformed-item guard, dedupe by guid/link after expiry filtering (`expires_at` past dropped), mapping through `processJobs` (title `Company: Role` split with "We Work Remotely" fallback, unrestricted region → "Worldwide" with HQ state ignored/restricted region preserved via region+country, `type` → employmentType, description stripped + Category/Skills lines, link verbatim for attribution), compact slug-derived id from the `weworkremotely.com` guid path (hashed fallback for non-URL/other-host guids). Fetcher + registration + idempotent catalog row (migration `20261229220000`, `supabase db push`). Also fixed the shared `inferEmploymentTypes` contract pattern (`contract(?:or)?`) so a bare `Contract` type maps to `contract`.
- Working Nomads job-board connector (#165, sixth connector on the validated path): board-level fetch of the free public JSON feed (`GET https://www.workingnomads.com/api/exposed_jobs/`, no key, ~35 entries in a single response with no pagination/cursor) — single bounded request, malformed-entry guard, dedupe by numeric id parsed from the `/job/go/<id>/` url, compact numeric ids (16-hex sha256 fallback), mapping through `processJobs` (company_name, location, url verbatim, ISO pub_date with offset, stripped description + `Category:` and `Tags:` lines from comma-separated tags, remote-only workplaceType), terms/rate uncertainty documented in the module header. Fetcher + `ats-bridge` registration + `VALID_ATS` entry + idempotent Worldwide/🌍 catalog row (migration `20261229230000`, `supabase db push`, preserving all existing `ats_companies_ats_check` values).
- English/German interface localization (#71): `src/lib/i18n/` adds typed EN/DE message dictionaries (domain-split, compile-time key parity), locale resolution (`locale` cookie preference wins, then `Accept-Language` q-weight matching, English fallback for unsupported/missing/invalid values), `t()` interpolation with safe EN fallback for missing/empty DE keys and key passthrough for unknown keys, a server-layout `LocaleProvider` setting `<html lang>`, and an accessible EN/DE `LocaleToggle` in the desktop sidebar and mobile header (cookie + `router.refresh()`). Navigation, settings forms/search profile/delete account, dashboard/tracker/salary/pipeline empty states, onboarding/submit flows and validation/status errors use translation keys; English values preserve existing e2e selectors; job titles/descriptions/evidence remain untranslated. Unit tests cover key parity/fallback/Accept-Language; new Playwright `e2e/i18n.spec.ts` covers toggle, `html lang`, cookie persistence, unsupported-locale fallback and phone-width overflow.

### Changed

- Upgraded Next.js and related tooling to a supported release (Next 16, App Router):
  dynamic route `params` are async (`Promise`-based, hence the shared `IdRouteContext`
  below), and route-level auth moved from the deprecated `middleware.ts` convention to
  `src/proxy.ts`.
- Migration application is now `supabase db push` exclusively: the production
  `supabase_migrations.schema_migrations` registry was created and backfilled with all
  21 applied versions (each verified against the live schema first), so the CLI applies
  exactly the delta instead of re-running history. Hand-applying migrations in the SQL
  editor is off the table — except destructive one-off runs in
  `supabase/manual-migrations/` (#129).
- Job cards no longer show the legacy source-pipeline badge ("🏠 Regional"/"🌐
  Worldwide"): the chip is now the employer's source country ("HQ 🇪🇬", from
  `source_country_code`), absent for country-less sources; `MODE_LABELS` removed
  (#139, follow-up to #81).
- The `quality-gate` skill doc is folded into AGENTS.md as the post-task
  "Quality gate checklist" and `skills/quality-gate/` removed — one home for
  agent guidance, with the checklist's enforcement points described as the repo
  actually runs them (pre-commit tsc + lint-staged, pre-push vitest + db-types
  drift gate, CI suite). The skill's third drift grep referenced a
  `check_duplicates` tool that does not exist in this repo and was dropped;
  checklist item 7 covers duplication manually.
- `docs/AUDIT_STATUS.md` retired: its open salary initiative moved to GitHub as
  #147 (salary reminder hardening — the reminder itself is already wired and
  runs monthly; #147 covers failure visibility, dedupe verification, and tests)
  and #148 (salary data-model redesign) with the live-schema answers embedded;
  the ARCHITECTURE §4 `salary_reports` reference repointed to the issues.
  Tracking now lives in one place — GitHub issues + Project #3.
- The job-alert email stays silent when a user has no confirmed candidates (#153):
  the generic "scan complete" note (`sendNewScanNotificationEmail`) is deleted,
  the deadline-exceeded path skips instead of sending it, and `sendScanNotifications`
  loses its `companiesScanned` parameter. An email now only ever arrives carrying
  new, confirmed, scored candidate jobs — each job at most once per user.
- `docs/implementation-progress.md` retired: every open item it tracked lives on
  GitHub issues + Project #3 cards (#46, #69, #71, #147, #148, #150, #151), and
  verification evidence lives in issue/PR comments, `docs/solutions/` writeups,
  and this changelog. AGENTS.md rule 5 records the retirement so it is not
  recreated; the README gained the same end-of-task responsibility in #156.
- UI revamp (#46): semantic slate/indigo token system replacing the old
  near-black/purple palette — `tailwind.config.ts` maps colors to `globals.css`
  CSS variables (`canvas`, `panel`/`panel-2`, `line`/`line-strong`,
  `ink`/`ink-strong`/`muted`/`dim`/`faint`, `accent`/`accent-soft`/`accent-ink`,
  `success`/`warning`/`danger`/`info`/`violet`), with RGB-triplet variables for
  alpha-modified tokens so Tailwind opacity modifiers (`bg-panel/60`,
  `bg-danger/10`, …) work through the tokens. Typography unified on Inter
  (display + body) with DM Mono kept for numerics; noise overlay removed;
  contrast tokens `--text-dim` → `#8b97ab` and `--text-faint` → `#7c8aa0`.
  Static conditional inline styles converted to Tailwind class variants/maps
  (`ActionBtn` tone prop, `FilterTabs`, tracker status pills/select, settings
  toggles/pills, `JobCardActions`, `JobBadges`, salary filter pills, onboarding
  and submit disabled states, landing clamp sizes/glow blobs, funnel stage
  `color-mix` borders), leaving only data-driven inline styles (score rings,
  per-stage/per-mode colors, bar widths, Recharts config, range accent color);
  hardcoded hex and Tailwind slate/indigo/rose/red built-ins swept onto tokens
  across 40+ components/pages (login Google logo brand fills, layout/manifest
  theme color, and email templates' literal hex kept as required — email
  templates re-paletted to the new theme). Theme-color/manifest updated to
  `#0f172a`.

### Security

- `getUserProfile()` no longer selects `gemini_api_key` into the profile payload sent to
  the browser; the key is read server-side only where a Gemini call is actually made
  (`/api/settings` GET's `has_gemini_key` contract unchanged).

### Fixes

- Monthly salary reminder workflow now runs Node with the `react-server`
  condition so the standalone script can import the server-only email module.
- Seniority eligibility gate now derives from the job title only (#180):
  `getMatchedLevels` in `src/lib/scoring.ts` matches `job.title` instead of
  `title + description`, so description mentions of `senior`/`staff`/`lead`/`architect`/
  managers no longer veto explicit working-student/Werkstudent or unlabelled titles;
  genuine unselected seniority titles (`Senior Engineer`, `Staff Engineer`, `Lead`,
  `Principal Architect`, `Head`, `Director`, etc.) still fail, and selected junior/mid
  behavior is unchanged. The seniority veto, display badge, and attribution evidence
  (`matchedSeniorityLevels`, `gates.exact_seniority.matchedTerms`) are title-derived;
  attribution gate order and shape are unchanged, and no student exemption or changes to
  required keywords, exclusions, meaningful-skill matching, global gates, scoring/Gemini,
  employment vocabulary, location semantics, or persistence were added. Frozen cohorts:
  41-row working-student cohort independent `exact_seniority` failures 6 → 0 (total
  179 → 173; other independent counts unchanged, all six transitioned rows keep their
  required/skill/title-exclusion failures); 485-row cohort independent `exact_seniority`
  34 → 0 (1837 → 1803), sequential `exact_seniority` 20 → 0, `passed`/pre-Gemini
  7 → 27. See `docs/solutions/features/2026-12-30-title-only-seniority.md`.
- SmartRecruiters postings had empty descriptions (#178): the fetcher read
  `jobAd.sections.jobDescription.content` while the documented `JobAdSection` contract
  exposes `title` + `text`, so schema-valid blank details silently wrote empty text and
  detail failures still reported source success. `smart-recruiters.ts` parses strict
  `{ title, text }` sections in priority order (jobDescription → qualifications →
  additionalInformation → companyDescription) with section labels and HTML stripping,
  validates list/detail payloads strictly (`Invalid SmartRecruiters list response shape`
  prevents detail fetches), and classifies every detail failure as
  `network`/`http`/`json`/`schema`/`blank`: valid nonblank text is remembered through the
  canonical `known-jobs.ts` seam (`smartRecruitersDescriptionKey`), prior nonblank text
  survives as a stale fallback with current list metadata, and otherwise the posting is
  deferred; a batch with nothing hydrated or stale returns `ok:false`
  (`SmartRecruiters hydration failed for all N listed postings`). Aggregate warnings
  through `FetcherResult.warnings` carry
  `listed`/`hydrated`/`staleFallback`/`failed`/`deferred`/`blankInvalid` plus per-reason
  counts (`http`/`network`/`json`/`schema`/`blank`). Employment type objects (`{ id,
label }`) normalize via `.label`; first-page enumeration and request ceilings are
  unchanged (no TTL cache/pagination). See
  `docs/solutions/bugs/2026-12-30-smartrecruiters-jobad-section-parsing.md`.
- Workable's known-job description cache never hit for canonical rows (#169): `known-jobs.ts` keys the in-memory map by canonical `raw_jobs.id` (`workable_<40hex>`), while `workable.ts` queried it with the local `${mode}_workable_${slug}_${shortcode}` id before the bridge canonicalized, so every known posting still issued a detail request. `canonicalPostingId()` moved to the shared `src/lib/canonical-posting-id.ts` (no bridge import from the fetcher), `workable.ts` now looks up `canonicalPostingId(c.ats, id, r.url)` — the same identity the bridge persists — and tests use production-shaped canonical IDs asserting one list request + one detail request for a known+unseen pair.
- Greenhouse postings whose board `location.name` is arrangement-only or a placeholder ("In-Office", "N/A") now fall back to the job's `offices` names — which the list endpoint already returned — instead of piling into "Location needs review" with `country_code NULL` (Cloudflare intern "In-Office" + offices ["Lisbon, Portugal"] → PT; Stripe "N/A" + offices ["US"] → US). The place-content check moved from `job-display.ts` to `job-normalization.ts` (`locationHasNoPlaceContent`) so the fetch layer and the display layer share one vocabulary (#137).
- Multi-region feed location strings no longer pin a region name as the city: "Europe, EMEA, Germany, European timezones" resolves Germany/DE with `city = null` instead of city "Europe", which made the RPC's city predicate demand a literal match no city has and hid pan-European postings from location-targeting profiles (#70 review finding). Region tokens (europe, emea, asia, africa, middle east, north/south america, latam, apac) are excluded in `cleanCityCandidate`.
- The admin company editor could not edit the Remotive catalog row: `VALID_ATS` lacked the value, so the edit form's ATS select mismatched and `buildCompanyPatch` rejected any save touching it. Added to `VALID_ATS` (kept out of the public submit dropdown — board-level sources aren't company-submittable) (#70 review finding).
- A hanging Gemini model took the entire fallback queue down with it: the batch filter's
  8s budget aborted the whole request and the fallback loop treated any abort as
  terminal, so every job in the batch failed open as `gemini-unavailable` even while the
  remaining models answered a live probe (confirmed on the 2026-11-28 Germany-pilot
  cache, where nothing got AI-reviewed). `callWithModelFallback` now owns a total budget
  plus a per-model timeout, gives each attempt its own linked signal
  (`AbortSignal.timeout` composed with the caller's via `AbortSignal.any` — no
  hand-rolled `setTimeout` timer left), converts a per-model timeout into a retry against
  the next model, and reserves a hard stop for caller-owned aborts only. Related: the
  300ms inter-batch pacing is now clamped to the request's remaining review budget, so a
  slow first batch can't push later batches past the deadline.
- `database.types.ts` had drifted from production — it lacked the two tables
  (`user_job_gemini_reviews`, `cron_run_lock`) and four `jr_*` RPCs that code already
  called, and five call sites needed `@ts-expect-error "regenerate DB types"`
  suppressions to compile. Regenerated from the live schema: suppressions dropped (the
  one intentional negative-test one in `settings.test.ts` stays), four jsonb sites
  tightened from `Json` to `NonNullable<Json>` to match real `NOT NULL` columns, and
  `p_search_profile` now sends SQL `NULL` where `undefined` previously defaulted to it.
- `gemini-3.1-pro-preview` was removed and replaced by free model `gemini-3.5-flash`
  2026-07-15 — this project's unbilled Gemini account sits in Google's zero-allocation
  free-tier bucket for that model, so every call to `gemini-3.1-pro-preview` returned 429 `limit: 0` regardless of
  usage; not rate-limited, structurally inaccessible on this billing tier.
- `jr_get_filtered_raw_jobs`'s `patterns` CTE wasn't materialized, so
  Postgres inlined it and re-ran every `jr_word_boundary_pattern()`/
  `jr_substring_pattern()` call (a `string_agg` + per-term `regexp_replace`
  over the settings arrays) once per row of `raw_jobs` instead of once per
  query — confirmed as `SQLSTATE 57014` ("canceling statement due to
  statement timeout") in Supabase's Postgres logs immediately after PR #60
  merged and its migration was applied. Reproduced and fixed locally via
  `EXPLAIN (analyze, buffers)` against the real schema at 30k/200k-row
  synthetic scale: 935ms → 544ms at 30k rows, 4,059ms → 1,413ms at 200k
  (gap widens with scale, as expected for an O(rows) cost being removed).
  Added `MATERIALIZED` to the CTE; also tightened the function's grants
  (`revoke ... from public, anon, authenticated`, previously only
  `public`). See
  `docs/solutions/bugs/db-filtering-timeout-and-gemini-quota.md`.
- `filterJobsWithGemini` had no persistent decision cache — every cache
  rebuild (every cron run, twice daily) re-sent every still-in-window job
  to Gemini from scratch, even ones already reviewed under the identical
  prompt, in an unpaced sequential batch loop that could burn through a
  model's per-minute quota partway through a cold rebuild — the direct
  cause of jobs randomly showing "⚠ Not AI-reviewed"/"⚠ Gemini quota
  exhausted" despite a valid key. New `user_job_gemini_reviews` table,
  keyed by `(user_id, job_id)` and scoped by a hash of
  `gemini_filter_prompt` (so editing the prompt naturally invalidates old
  decisions); only real decisions are ever persisted, so a job that failed
  open retries on the next rebuild instead of staying stuck unreviewed.
  Added 300ms pacing between batches. `gemini.ts` split into
  `gemini-model-fallback.ts`, `gemini-batch-filter.ts`, and
  `gemini-review-cache.ts` to stay under this project's own
  `max-lines`/`complexity` lint limits once the new logic pushed both over
  their caps. Also fixed `/pipeline`'s "Settings filter" tooltip, which
  still described pre-PR#60 behavior (seniority gate only) instead of the
  five gates it now actually covers. See
  `docs/solutions/bugs/db-filtering-timeout-and-gemini-quota.md`.

- The same tail companies (SmartNews, Elements Interactive, Learnosity, Plan A)
  got skipped on every cron run that hit its time budget, regardless of batch
  size (39 companies one day, 23 the next, same losers both times) — the
  non-Workable dispatch order had no stable sort, so the same companies
  landed in the same array position every run, and the time-budget skip logic
  always drops whichever tasks haven't been dispatched yet. Added a rotating
  dispatch cursor (`dispatch-cursor.ts`): sorts that bucket into a stable
  order and resumes right after the last company actually dispatched last
  run, persisted in `app_config.dispatch_cursor`. Proven (not just asserted)
  to cycle every company through the skipped position exactly once per full
  rotation under a sustained partial-skip pattern — the naive "resume by
  canonical order" version gets stuck oscillating between two companies
  forever. Workable's own dispatch bucket is untouched. See
  `docs/solutions/bugs/issue-52-dispatch-rotation-cursor.md`.
- An active company with both pipelines (`pipeline_local`, `pipeline_global`)
  disabled got zero fetch tasks queued in `fetchAllCompanyJobs`, silently —
  not skipped, not errored, just never dispatched or logged at all.
  `is_active` alone didn't catch this. Added a shared `missingPipeline()`
  check (`companies-table.ts`) used by the public submit route and both admin
  company routes (`POST`, and `PUT` — merged against the row's current state
  first, so a patch touching only one field still gets validated against the
  state it would produce), rejecting the combination instead of accepting it
  silently.
- `FETCH_TIME_BUDGET_MS` only ever stopped _new_ company fetches from being
  queued — already-dispatched fetches ran to completion regardless, so on its
  own it was never a guarantee the fetch phase actually finished by 270s.
  Added `HARD_FETCH_CUTOFF_MS` (250s), a real ceiling on how long
  `runCronJob` waits for the fetch phase before moving on with whatever's
  been fetched so far, landed below the soft budget so in-flight fetches keep
  running in the background instead of being cancelled. Separately: most
  Workable request volume was redundant — every cron run re-fetched every
  open role's detail page unconditionally, even for jobs already on file with
  an unchanged description, very likely most of what tripped Workable's rate
  limiter in the first place. New `known-jobs.ts`: a run-scoped
  `Map<id, description>` loaded once before dispatch; `fetchWorkable` reuses
  the stored description and skips the detail-page network call on a hit. See
  `docs/solutions/bugs/issue-52-504-recurrence-part6.md`.

- Teamtailor's public `jobs.json` now serves JSON Feed
  (`Content-Type: application/feed+json`) for at least some companies
  (confirmed: Full Fabric), which the shared `parseJsonBody()` content-type
  gate rejected outright — `"application/feed+json"` doesn't contain the
  substring `"application/json"` the check looked for, so a valid,
  parseable job listing got discarded as "Non-JSON response." Gate now
  accepts any `+json` structured-syntax suffix (RFC 6839), and
  `teamtailor.ts` gained a parsing branch for the JSON Feed `items[]` shape
  alongside the legacy `data[]` shape. Full Fabric's board is alive and
  correctly configured — this was purely a parser bug, not a dead board.
  Yodo1 (the only other `ats=teamtailor` company) is being moved off the
  ATS pipeline separately and isn't blocked on this fix. See
  `docs/solutions/bugs/issue-52-teamtailor-feed-json.md`.

- `markWorkableSlugsBlocked24h()` (`run-state.ts`) computed one flat cooldown
  expiry and applied it to every slug in a blocked batch, so a group that got
  429'd together also came off cooldown together, ~24h later — walking
  straight back into the same thundering herd that blocked them. A live
  storm (2026-07-08 00:04) blocked 33 slugs together and, per the retest 95
  minutes later, was on track to repeat the cycle on the same ~90-minute
  window the next day. Now jitters each slug's expiry independently in
  `[20h, 28h)`. Same storm run also skipped 39 non-Workable companies
  ("time budget exceeded") because Workable dispatch shared one global
  8-slot concurrency pool (`fetch-jobs.ts`) with every other ATS type — a
  Workable company can hold a slot for up to 90s while only ever making
  progress through 2 internal lanes, so a released batch could occupy 5+ of
  the 8 shared slots and starve dispatch for everyone else. Workable now
  gets its own pool capped at its lane count, run alongside the other-ATS
  pool via `Promise.all` instead of sharing one. Secondary: `workable.ts`'s
  "job detail fetches failed" warning now distinguishes a 429 that exhausted
  retries from a genuine dead/removed link, previously bucketed identically.
  See `docs/solutions/bugs/issue-52-504-recurrence-part5.md`.

- `fetch-jobs.ts`: `withConcurrencyLimit` called every task unconditionally
  before checking the concurrency limit, so the limit only throttled how
  fast the dispatch loop advanced, not how many tasks actually ran —
  measured 217 of 266 companies dispatching concurrently against a
  requested cap of 8 in the 2026-07-05 production log. This is the root
  cause of a cluster of generic `Network/Timeout` errors previously
  suspected to be local network flakiness. Rewritten as a worker-pool
  (`limit` workers pulling from a shared task index); a same-day re-run
  confirmed peak concurrency dropped to exactly 8 and `Network/Timeout`
  errors dropped from 19 to 1. See
  `docs/solutions/bugs/issue-52-429-404-followup-part3.md`.
- ATS fetchers trusted `res.ok` to mean "this body is JSON," which a
  200-status WAF/bot-challenge page defeats, producing a misleading
  `Parse Error: SyntaxError` instead of the real cause (confirmed repro:
  Artefactual Systems Inc. on Breezy). Added `safeFetchJson()` (`http.ts`)
  checking status, then `content-type`, then parsing; migrated `breezy.ts`.
  Rollout now complete: `teamtailor.ts`, `ashby.ts`, `greenhouse.ts`,
  `lever.ts`, `smart-recruiters.ts`, `bamboohr.ts` migrated in full, and
  `workable.ts`'s list-call (its per-job detail-fetch path is untouched on
  purpose — see below). `http.ts`'s `safeFetchJson` was split into
  `parseJsonBody` (takes a `Response | null` directly) + a thin
  `safeFetch`-calling wrapper, so `workable.ts` — which queues/retries its
  own fetches — can reuse the parsing half without duplicating it.
  `teamtailor.ts` additionally gained an explicit `Array.isArray` guard on
  the parsed body's `data` field: `safeFetchJson` only confirms the body
  parsed as JSON, not that it matches the expected shape, and Yodo1's board
  returned valid JSON with no `data` array, crashing the old `data.length`
  on `undefined` — a live instance of this caught during validation, see
  `docs/solutions/bugs/issue-52-429-404-followup-part4.md`. No equivalent
  guard was added to `greenhouse.ts`, `lever.ts`, or `smart-recruiters.ts`,
  which have the same latent shape-trust issue with no fallback — flagged
  in-code, not fixed, with no live evidence of it firing for those three.
  `smart-recruiters.ts`'s per-job detail-fetch loop (left on the old
  pattern, same carve-out as `workable.ts`'s) has a separate pre-existing
  issue: a bad detail response returns `null` and the job is silently
  dropped rather than falling back to a list-level description — also
  flagged, not fixed, out of scope for this rollout.
- JazzHR removed entirely (fetcher, `ATSType` union member, submit-form
  option, and all references) — confirmed dead. Two companies (TED,
  Roadpass Digital) were being dispatched twice, once under their real ATS
  (success) and once under a dead `jazzhr` duplicate row (timeout); a third
  duplicate row (Humi Inc) was found via DB check before deleting anything.
  All three duplicate rows removed from `ats_companies`. Separately, 13
  companies confirmed permanently 404ing on their real ATS host (9
  Greenhouse, 3 Lever, 1 Ashby — not all Workable, as first assumed) were
  paused (`is_active = false`).
- `fetchWorkable`: a job's detail page can 404 between the list call and
  the detail fetch (delisted, stale shortcode) and was silently falling
  back to the list description with no visibility. `FetcherResult` gained
  an optional `warnings` field (distinct from `error`) — the company still
  reports success, with a `"N/M job detail fetches failed (dead/removed
links)"` note surfaced separately in `cron_logs_v2` (new `warnings
text[]` column) and the `cron:log` console summary.
- `run-state.ts` / `workable.ts`: `markWorkable429` only ever protected
  _future_ runs — it fed a set that gets flushed to the DB after the fetch
  phase already finished, so a slug that 429'd had zero cooldown for the
  rest of the run that discovered it. Combined with the ceiling-triggered
  give-up path never calling `markWorkable429` at all (confirmed via a live
  local run: 415 429s, 0 "marking blocked" lines), a company with many job
  listings could have every single detail-page request independently
  re-discover the same 429, each paying up to the 90s ceiling — one company
  alone took 562s. `markWorkable429` now blocks immediately for the rest of
  the current run, the ceiling-triggered 429 path now actually calls it, and
  the detail-page fanout checks the block before each request instead of
  only once before the list call. See
  `docs/solutions/bugs/issue-52-504-recurrence-part4.md`.

- `src/app/submit/page.tsx`: `ATS_TYPES` (the ATS-type `<select>`'s options —
  value, label, slug-hint) was defined inline in the component, a
  pre-existing violation of this repo's react-component-architecture
  convention (constants always move out of component files). Extracted to
  `src/lib/constants.ts`, next to the existing `VALID_ATS`. No behavior
  change. See `docs/solutions/bugs/issue-52-429-404-followup-part4.md`.

- `runner.ts`: zero logging existed for any step between the upsert phase and
  the end of the function — `app_config` update, `flushWorkable429sToDB`,
  `flushDomainCountsToDB`, and the `cron_logs_v2` insert itself all only
  logged on failure, and three of the four didn't even log that. `cron_logs_v2`
  has had no successful row since 2026-07-02 despite scheduled runs
  continuing on both daily triggers, and there was no way to tell from the
  logs which of these four steps — or something after all of them — was
  where the run stopped reaching the DB. Added a success-path log line after
  each step, matching the existing `[cron] <phase> done (+Xms)` pattern from
  the fetch/upsert phases. This is diagnostic only — it does not fix a known
  root cause, because there isn't a confirmed one yet; it exists so the next
  hard-killed run leaves an exact line of death instead of requiring another
  round of guessing.
- `runner.ts`: the `cron_logs_v2` insert's own error was discarded — the
  destructured `error` was never read, so a failing insert into the table
  that exists specifically to record run failures was itself invisible.
  Now captured and logged.
- `flushDomainCountsToDB` / `flushWorkable429sToDB` (`run-state.ts`): the
  empty-input early return in both was a silent no-op with no log line,
  indistinguishable in the log from "never reached this line at all." Both
  now log which branch they took.

- `queueByHost` (`http.ts`), shared by Greenhouse/Lever/Ashby/SmartRecruiters/
  JazzHR/Breezy/Teamtailor: was a single fully-serial chain per host — the
  same shape of bug Workable had before its own fix above, just never
  exercised hard enough to notice. This is why the 504 came back after the
  Workable lane pool and cron time budget both shipped: SmartRecruiters'
  per-company detail-page fanout (`pLimit(5)`) funnels into this same shared
  host queue across every SmartRecruiters company in the run, so it scales
  wall-clock time the same way Workable used to. Replaced with a
  `HOST_LANE_COUNT`-lane pool per host, mirroring `WORKABLE_LANE_COUNT`.
- `safeFetch` and `fetchWorkableUrl`: added a 90s total-wall-clock ceiling
  per call, independent of retry count. Without it, a single persistently-429
  or slow host could hold its lane for close to the full theoretical worst
  case (4 attempts × 45s timeout + 3 × 30s backoff ≈ 270s) — and because a
  lane is a serial chain, every other request queued behind it in that lane
  waits for the whole thing, regardless of the cron's own dispatch-time
  deadline (`fetch-jobs.ts`), which has no power over work already in flight.
- Added `console.log`/`console.error`/`console.warn` at the per-request layer
  (`safeFetch`, `fetchWorkableUrl`), per-company dispatch layer
  (`fetch-jobs.ts`), and per-phase layer (`runner.ts`) — there was previously
  zero logging anywhere in the fetch pipeline, so when Vercel hard-kills a
  run at 300s, the function dies before the `cron_logs_v2` insert ever runs
  and nothing is recorded anywhere. See
  `docs/solutions/bugs/issue-52-504-recurrence-part3.md`.
- Workable fetcher: the single fully-serial request queue introduced to fix the
  July 2 429 recurrence scaled wall-clock time linearly with total request count,
  turning a ~150s cron run into a 300s Vercel timeout (504). Replaced with a
  2-lane bounded pool (`WORKABLE_LANE_COUNT`, round-robin) — throughput scales
  with lane count while every request still staggers behind the others in its
  lane, so it isn't the unstaggered burst that caused the original 429s.
- Cron route (`/api/cron`): fetch phase now runs against an explicit 270s
  deadline (`FETCH_TIME_BUDGET_MS` in `runner.ts`) instead of an unbounded
  concurrency-limited loop. Companies not yet dispatched when the deadline
  passes are recorded as `"<company> (<mode>): Skipped — time budget exceeded"`
  in `errors`/`cron_logs_v2` rather than silently missing; already-dispatched
  fetches are left to finish rather than cancelled. `maxDuration = 300` added
  to the route explicitly (matches the existing Hobby + Fluid Compute ceiling —
  doesn't raise it, just stops relying on an implicit default).
- Dashboard rebuilds for profiles reaching the 2,000-row pool cap intermittently
  500'd with `SQLSTATE 57014`: the RPC's final `jsonb_agg(to_jsonb(job))` over
  up to 2,000 full rows (~20 MB) runs ~10–13 s, at the project statement-timeout
  boundary, so outcomes flip-flopped with cache warmth (#127). Measured cost
  scales super-linearly with `p_limit` and is independent of the age window.
  `jr_get_filtered_raw_jobs_for_profile` now declares its own
  `set statement_timeout = '30s'` budget — the workload is bounded by `p_limit`,
  so the bound is explicit; the application layer keeps its 50 s request
  deadline. See `docs/solutions/bugs/2026-12-07-dashboard-statement-timeout-and-migration-registry.md`.
- Location normalization covered only ~37 countries: postings from Greece,
  Colombia, Costa Rica, Toronto, Shibuya, … stayed `country_code NULL` and piled
  up in "Location needs review" (572+ rows naming a missing country, 314 of them
  fetched in a single week) (#130). `COUNTRY_CODES`/`COUNTRY_NAMES` now cover
  the full ISO 3166-1 alpha-2 set with common aliases, `CITY_COUNTRIES` ~50 →
  ~215 entries, and state-name/region aliases (Texas, Illinois, Colorado,
  Maryland, `U.S.`, `US-PERM`, `US-Remote`) join the `california` precedent.
  Conservative guards: bare two-letter tokens colliding with US state
  abbreviations (23 codes incl. AL, AR, AZ, CA, CO, DE, GA, ID, IL, IN, LA, MA,
  MD, ME, MN, MO, MT, NE, PA, SC, SD, TN, VA) never resolve as country codes
  ("Chicago, IL" resolves US via the city map, "Wilmington, DE" stays
  unresolved instead of Germany), `georgia` is deliberately absent as a country
  alias (US-state collision; country-Georgia resolves through Tbilisi), and
  arrangement-only locations stay unresolved. Production backfill ran twice
  (1,476 + 633 rows resolved; 1,149 + 14 wrong stamps corrected, ~149 cleared
  to NULL); residual NULLs are arrangement/placeholder strings only. See
  `docs/solutions/bugs/2026-12-08-location-normalization-coverage.md`.
- "UK" normalizes to "GB" on profile save and in the RPC location predicate, so
  legacy UK-targeting profiles keep matching GB-coded postings (#130).
- Arrangement-only locations ("Hybrid", "In-Office", "N/A", "Any Office or
  Remote") rendered as the job's location; they now render "🌍 Location not
  specified" — the arrangement itself still shows as a role trait. The check is
  Unicode-aware (non-Latin place names like 東京 keep rendering) (#135/#136).
- City/state coverage gaps exposed by the backfill closed in a follow-up:
  Toronto (138 rows), Shibuya/Koto City (95), 6th of October City/Maadi (88),
  Columbus/Bellevue/Palo Alto/Nantes/Toulouse/Bordeaux/Versailles/Poznań (ASCII
  fallback included)/Medellín (accented form), Sydney (#134).

### Refactoring

- Type-layer consolidation from the AGENTS.md compliance audit: `Pipeline` is now an
  alias of `JobMode` — `"local" | "global"` is spelled out in exactly one place
  (`src/types/job.ts`); the five route files that hand-rolled
  `{ params: Promise<{ id: string }> }` context types share one exported
  `IdRouteContext` (`src/types/api.ts`); and `/api/cron`'s response shape is a shared
  `CronRunResponse` discriminated union used via `satisfies` by the handler and typed by
  the admin cron panel — which surfaced and fixed a latent bug where the panel read
  `.error` on the success arm.
- Removed the codebase's last `any` escapes and every `eslint-disable` comment: the
  three `as any` test doubles are typed (`SupabaseClient`, or the
  `SupabaseClient & handles` intersection where assertions introspect the upsert mock,
  via the same `as unknown as` idiom product code uses), and `smoke-test-email.ts`
  reads the nodemailer version from a static JSON import instead of `require()`.
- `pLimit`'s undocumented 500ms inter-chunk pause is now `P_LIMIT_CHUNK_PACING_MS` with
  its external rate-limit invariant written down, per the comment rule for
  protocol-level constraints.
- Comment/doc ledger sweep: forbidden labels (`Tier N`, `Bug N`, `I1:`-style tags) and
  history-narrating comments removed from `e2e/` and `scripts/`; `AGENTS.md`'s stale
  claims corrected (proxy matcher list, Next.js version, auth flow facts) and the closed
  June audit ledger deleted in favor of `docs/AUDIT_STATUS.md`'s live half.
- Moved date, seniority, excluded-keywords, blacklisted-locations, and
  global-mode filtering out of `buildFeed()`/JS and into a single Postgres
  RPC, `jr_get_filtered_raw_jobs` (PR #60,
  `docs/solutions/features/2026-07-11-db-level-job-filtering.md`) —
  replaces the old `.select("*").in("mode", ...).order().limit(2000)` call
  in `dashboard/route.ts` with pre-filtered results plus a funnel object
  (`total_fetched`, `after_date_filter`, `after_settings_filter_coarse`).
  Required-keywords and skill-match stay in JS as a precision recheck on
  the DB's coarse superset — the boilerplate-window/distinct-match logic
  behind `hasMeaningfulKeywordMatch` doesn't translate cleanly to SQL (see
  the plan doc, §2.3). Shipped without its own regression test for the RPC
  call path and without the query-performance check the plan doc itself
  flagged as outstanding (Task 1's `EXPLAIN ANALYZE`) — both gaps, and
  their consequences, are covered in
  `docs/solutions/bugs/db-filtering-timeout-and-gemini-quota.md`.
- `e2e-login/route.ts` (`POST`): kept unchanged per the safety rules in `AGENTS.md`
  ("The e2e-login route works as-is. Do not modify it") (row #24 exempt).
- `verify-domain-counts-coverage.ts`: decomposed IIFE complexity by splitting
  stats logging, task building, delta reporting, and Breezy/Teamtailor status checks
  into helper functions; replaced local limiter with imported `withConcurrencyLimit`
  (complexity 20 → resolved, audit row #23).
- `tracker/[id]/route.ts` (`PATCH`): fields extraction and validation helper
  `buildTrackerPatch` moved to `lib/tracker-route.ts` (complexity 11 →
  resolved, audit row #22).
- `CompaniesTable.tsx`: split into a thin render layer, a stateful hook
  (`hooks/useCompaniesTable.ts` — owns load/save/delete/edit state) and
  pure logic (`lib/companies-table.ts` — `filterCompanies`, `formFromRow`,
  `EMPTY_FORM`) (154 lines/no tests → resolved, audit row #21).
- `submit/route.ts` (`POST`): four sequential required-field guards replaced
  with a single `validateSubmitPost` call; `countryFlag` lookup extracted —
  both moved to `lib/submit-route.ts` (complexity 13 → resolved, audit row #20).
- `salary/route.ts`: `aggregateSalaries` + its helpers (`pickAmount`,
  `bucketExperience`) and `validateSalaryPost` extracted to
  `lib/salary-route.ts`; POST body validation replaced with a single
  `validateSalaryPost` call (complexity 13×2 → resolved, audit row #19).
- `dashboard/route.ts` (`GET`): rebuild pipeline (date → settings →
  global-mode → Gemini → score → merge) extracted into `buildFeed()` in
  `lib/dashboard-route.ts`; enabled-pipeline list into `enabledModes()`.
  Handler is now: auth → cache check → fetch raw → `buildFeed` → write cache
  → respond (complexity 13 → resolved, audit row #18).
- `LandingContent.tsx`: three data-driven sections (demo job cards, pipeline
  funnel, feature grid) extracted into their own components —
  `DemoJobCards.tsx`, `PipelineFunnel.tsx`, `FeatureGrid.tsx` — each owning
  its own static data. No behavior change; page still prerenders static
  (203 lines/max-lines-per-function warning → resolved, audit row #16)
- Workable fetcher: single host-keyed request queue (was keyed by job mode,
  letting local/global requests race on the same host) shared by list and
  detail-page calls; detail calls now get the same 429 retry/backoff as the
  list call instead of bypassing rate-limiting entirely
- `safeFetch`: retry budget 2 → 3, backoff cap 15s → 30s so a longer
  `Retry-After` value is honored in full instead of truncated
- `scoring.ts`: `passesSettingsGate`'s five sequential checks (seniority,
  excluded keywords, required keywords, blacklisted locations, skill match)
  split into individually exported, individually testable gate functions
  composed with `&&` (complexity 14 → resolved, audit row #12)
- `job/[id]/page.tsx`: tags row and score-breakdown JSX (previously inline,
  duplicating logic already split out of `JobCard.tsx` in row #9) extracted
  into `JobDetailBadges.tsx` (new — untruncated variant of `JobBadges`, since
  the detail page has room to show the full skill lists) and the existing
  `JobScoreBreakdown.tsx` is now reused as-is (232 lines/complexity 14 → 164
  lines, resolved, audit row #13)
- `DashboardClient.tsx`: split into a thin render layer, a stateful hook
  (`hooks/useDashboardFeed.ts` — owns fetch/rebuild/tracked-ids state) and
  pure logic (`lib/dashboard-client.ts` — mode counting, pipeline filtering);
  loading state, error state, and the filter tab bar extracted into
  `DashboardLoadingState.tsx`, `DashboardErrorState.tsx`, `FilterTabs.tsx`;
  `FilterMode` moved out of the component file into `lib/types.ts` (172
  lines, complexity 14 → resolved, audit row #14)
- `gemini.ts`: `callGemini` and `generateApplicationStrategy` each hand-rolled
  the same "try each model in MODEL_QUEUE, bail immediately on an invalid
  key, otherwise fall through and track whether every failure was
  quota-related" loop; extracted once into `callWithModelFallback` /
  `tryModelCall`. `filterBatch` split into `buildResultMap` (idx
  validation/dedup + missing-decision logging) and `failOpenResultMap`
  (whole-batch failure path) so the batch-level try/catch stays simple
  (complexity 11/14/11 → resolved, audit row #15)

### Testing

- Added shadow scheduler coverage (`source-schedule-fixtures.ts` and
  `source-schedule-*` test suites): core selection with 41 due core sources
  retaining eight background slots and never exceeding 40 slots, deferral/
  lateness/`capacity_infeasible` with explicit pins and daily demand, yield
  ranking ignoring response totals and headquarters, mode/stagger determinism,
  background FIFO/full-cycle/unused-core spill/skipped fairness, valid-empty vs
  transient/hard/persistence failure paths, demotion threshold and recovery,
  shadow observation flag/error isolation/no state writes, runner integration
  showing unchanged fetch/RPC/upsert/cursor/cache/email/`last_cron_at`, frozen
  shadow report comparison/rotation/gate on-hold behavior, CLI dry-run/output,
  selector guard updates, and shadow migration typing/RLS/rollback.
- Added regression coverage for canonical city identity and structured
  Greenhouse parsing (`city-identity.test.ts`, `city-identity-sql.test.ts`,
  `greenhouse-structured-location.test.ts`, `location-repair.test.ts`), the C3
  selector-never-reads and migration guarantees
  (`schedule-state-selector-never-reads.test.ts`,
  `source-schedule-state-migration.test.ts`, `source-baseline-report-*.test.ts`,
  `source-baseline-rotation.test.ts`), and the Arbeitnow evaluation tooling
  (`arbeitnow-evaluation-{report,gates,yield}.test.ts` and the admin route
  test), covering alias/idempotency/SQL semantics, frozen report/window/query
  reproducibility, non-zero cursor rotation reconstruction, evidence gates, and
  read-only route/CLI behavior.
- Added `gemini-review-cache.test.ts` (9 tests): cache-hit reuse without
  calling Gemini, cache-hit on a cached fail, only-uncached-jobs-get-called,
  fail-open results (quota exhausted, missing idx) deliberately never
  persisted, cache-read failure treated as empty rather than blocking the
  request, a prompt change reaching Gemini again, and multi-batch handling
  — direct coverage for the persistent review cache added in
  `docs/solutions/bugs/db-filtering-timeout-and-gemini-quota.md`.
- `workable-rate-limit.test.ts`: replaced tests asserting full serialization
  (`spread > Nms`) with tests asserting a `maxActive` concurrency counter
  bounded by `WORKABLE_LANE_COUNT` — the old assertions defined "correct" as
  "takes at least N seconds of pure stagger," which is what caused the 504,
  not a regression guard against it.
- `cron-fetch-jobs.test.ts`: added coverage proving the dispatch loop stops
  starting new fetches once a mocked clock crosses the deadline, and that nothing
  is skipped when every fetch finishes inside it.
- Added direct coverage for `passesExcludedKeywordsGate`,
  `passesRequiredKeywordsGate`, `passesBlacklistedLocationsGate`, and
  `passesSkillMatchGate` in `scoring.test.ts` (audit row #12)
- Added `dashboard-client.test.ts` covering `computeModeCounts` and
  `filterJobsByMode` extracted from `DashboardClient.tsx` (audit row #14)
- Added direct coverage for `generateApplicationStrategy` (success,
  model-fallback, invalid-key short-circuit, quota exhaustion) — previously
  untested (audit row #15)

## [2.1.1] - 2026-07-02

### Refactoring

- `SubmissionsTable.tsx`: extracted the per-row render (metadata, test-result
  badge, action buttons vs. status badge) into `SubmissionRow.tsx`, dropping
  the `rows.map` callback's branching out of the parent function
  (complexity 14 → resolved, audit row #11)
- `admin/submissions/[id]/route.ts`: extracted the approval side-effect into
  `lib/admin/approve-submission.ts` and the update-patch builder into
  `lib/admin/build-submission-patch.ts` (complexity 16 → resolved, audit row #10)

### Testing

- Added `build-submission-patch.test.ts` and `approve-submission.test.ts`
  covering the logic extracted from `admin/submissions/[id]/route.ts`

## [2.1.0] - 2026-07-02

### Refactoring

- `settings.ts`: `mergeWithDefaults` rewritten from field-by-field branches to
  a table-driven loop over `SIMPLE_MERGE_FIELDS`, isolating the two fields
  that need special handling (`gemini_filter_prompt`'s fallback floor,
  `scoring_weights`' normalisation) from the rest (complexity 23 → resolved,
  audit row #6)
- `AdminComponents/DefaultsForm.tsx`: split into a thin render layer, a
  stateful hook (`hooks/useDefaultsForm.ts`), and pure logic
  (`lib/defaults-form.ts`) (320 lines, complexity 21 → resolved, audit row #7)
- `ats-bridge.ts`: replaced the 9-branch ATS-type switch with a fetcher lookup
  map (complexity 21 → resolved, audit row #8)
- `JobCard.tsx`: split the tags row, expanded score panel, and action buttons
  into `JobBadges`, `JobScoreBreakdown`, and `JobCardActions`; moved the live
  score recompute into `computeLiveDisplayScore` (`lib/scoring.ts`) and the
  posted-date label into `lib/job-display.ts` — both were duplicated verbatim
  in `job/[id]/page.tsx`, which now imports the same helpers instead
  (complexity 19 → resolved, audit row #9)

### Testing

- Added `defaults-form.test.ts` covering the logic extracted from
  `DefaultsForm.tsx`
- Added dispatch coverage for all 9 ATS fetcher types and the unknown-ATS
  error path in `ats-bridge.test.ts`
- Added `compute-live-display-score.test.ts` and `job-display.test.ts`
  covering the score/date logic extracted from `JobCard.tsx`

## [2.0.0] - 2026-07-02

### Breaking Changes

- Removed visa pipeline (collapsed into global pipeline) - `refactor(types): one source of truth for JobMode`
- Removed hardcoded AGE_CAP_DAYS cutoff - now fully configurable via user settings

### Features

- Per-user seniority configuration in `/settings` - users can select junior/mid/senior/staff levels independently
- Per-user timezone/region filtering for global pipeline
- REMIND_AFTER_DAYS configurable via environment variable
- Build caching and maxFailures in cron job
- Two-query approach for salary reminders script
- Last admin protection - prevents admin from deactivating their own account
- Self-service account deletion in settings
- Email alerts toggle separated from salary reminders
- Review badge added to alert emails

### Fixes

- Rate-limit ATS fetchers hitting shared-host APIs (per-host queue + 429 retry)
- Gemini key settings UI issues
- Salary reminder yml failing due to package.json lookup
- Workable fetch timeout to prevent hangs
- Atomic increment for domain_counts flush
- Updating default profile values no longer changes user data
- Split email-alerts toggle, gated salary cron on it
- Redirect unauthenticated users to /login + sign out blocked users
- Job cutoff issue fix
- Clean up raw_jobs when deleting a company
- Add timeout to Workable detail fetch
- Remove hardcoded AGE_CAP_DAYS cutoff
- Salary reminders script uses two-query approach
- `cron_logs_v2.errors` could never contain a `429` — `fetchCompany()` caught
  every fetcher's own error internally but the dispatch switch only pulled
  `result.jobs` and discarded `result.error`, hardcoding `error: null`
  unconditionally; a rate-limited company and a company with zero open roles
  were indistinguishable in the log until this was fixed (issue #52 follow-up)

### Security

- Added security headers
- Stop leaking raw Supabase error messages to clients
- Migrate user-scoped routes off service-role client (RLS enforcement)

### Chores

- Upgraded runtime to Node 24: `engines.node` set to `>=24`, `@types/node`
  bumped, `.nvmrc` pinned, CI workflows updated. Node 24 ships a native
  global `WebSocket`, which eliminates the Supabase Realtime startup crash
  that previously required the `ws` package workaround on Node 20
- Added `.eslintrc.json` complexity/size rules (`max-lines-per-function`,
  `complexity`, `max-lines`, all set to `warn`) and created
  `src/docs/AUDIT_STATUS.md` to track the resulting fix queue
- Added the quality-gate skill doc

### Refactoring

- Phase 1: Shared foundations (pure addition, zero behavior change)
- Phase 2: Split AdminComponents.tsx into one file per component
- Phase 3: Styles and a{css, a11y cleanup
- Phase 4: Migrate user-scoped routes off service-role client
- Phase 5: Stop leaking raw Supabase error messages to clients
- Phase 6: Process scaffolding from codebase audit
- Split landing page into server + client components
- Migrate /tmp to supabase for persistence
- `admin/defaults/route.ts`: extracted request validation and patch
  construction into `lib/admin/build-defaults-patch.ts` (complexity 47 →
  resolved, audit row #1)
- `ats-utils.ts`: split the 815-line/complexity-16 file into smaller,
  independently-testable functions (audit row #2)
- `admin/companies/[id]/route.ts`: extracted patch-building into
  `lib/admin/build-company-patch.ts` (complexity 26 → resolved, audit row #4)
- `SettingsForm.tsx`: split into a thin render layer, a stateful hook
  (`hooks/useSettingsForm.ts`), and pure logic (`lib/settings-form.ts`)
  (605 lines, complexity 21, 29 useState → resolved, audit row #3)
- `runner.ts`: extracted `fetch-jobs.ts`, `send-scan-notifications.ts`, and
  `upsert-raw-jobs.ts` into `lib/cron/`, each independently tested
  (complexity 24, 160-line function → resolved, audit row #5)

### Testing

- Added Playwright e2e testing infrastructure
- Added regression suite for safeFetch per-host queue and 429 retry
- Added coverage for api-errors, constants, jobs/[id], tracker
- Added coverage for POST /api/submit
- Added salary route unit tests (ilike sanitization, 404/500 handling)
- Added passesGlobalModeGate unit tests
- Added onboarding staleness bug tests
- Added email notification tests for cron job
- Fixed settings e2e test toggle selectors, removed a dead visa-pipeline
  reference from the suite, added a GET timeout

## [2.0.0-alpha] - Initial alpha release

### Features

- Multi-tenant job-hunting SaaS
- Personalized, scored job feed across all enabled pipelines
- Pipeline funnel visualization (/pipeline)
- Kanban-style application tracker (/tracker)
- Community-sourced salary explorer (/salary)
- Per-user skills, seniority, keyword rules, pipelines, and Gemini prompt (/settings)
- Public form to suggest new companies (/submit)
- Admin panel for users, companies, global defaults, pending submissions
- Nine ATS integrations: Greenhouse, Lever, Ashby, Workable, Teamtailor, Breezy, SmartRecruiters, BambooHR, JazzHR
- Three-stage filtering pipeline: Date → Settings (regex) → Gemini
- Per-user Gemini API key for AI filtering
- Email alerts (scan complete + monthly salary reminders)
- GitHub Actions scheduling (twice daily + monthly)
