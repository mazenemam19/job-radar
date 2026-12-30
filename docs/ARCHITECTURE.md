# Job Radar — Architecture

Job Radar is a multi-tenant job-hunting SaaS. It scrapes every job posted by
hundreds of ATS-listed companies — **ingestion is role-agnostic**, pulling
whatever each company has open, not just frontend roles — then filters and
scores each job **per user**, against that user's own skills, seniority
preference, keyword rules, and Gemini prompt.

---

## 1. Tech stack

| Layer           | Choice                                                             |
| --------------- | ------------------------------------------------------------------ |
| Framework       | Next.js 16 (App Router), TypeScript, React 19                      |
| Styling         | Tailwind CSS + inline-style dark theme, GSAP for motion            |
| Database / Auth | Supabase (Postgres + Supabase Auth, Google OAuth)                  |
| AI              | Google Gemini (`@google/genai`), **per-user API key**              |
| Email           | Nodemailer over SMTP                                               |
| Scheduling      | GitHub Actions (cron) calling a protected API route                |
| Testing         | Vitest (unit) + Playwright (e2e)                                   |
| Charts          | Recharts                                                           |
| Hosting target  | Vercel (implied by `VERCEL_PRODUCTION_URL`, `maxDuration` exports) |

---

## 2. High-level architecture

```mermaid
flowchart TB
    subgraph Scheduler["GitHub Actions"]
        A1["cron.yml — twice daily"]
        A2["salary-reminders.yml — monthly"]
    end

    subgraph Vercel["Next.js App (Vercel)"]
        MW["proxy.ts — session/blocked-user gate"]
        CronRoute["/api/cron"]
        Dashboard["/api/dashboard — Lazy C rebuild"]
        Settings["/api/settings"]
        Admin["/api/admin/*"]
        Pages["App Router pages"]
    end

    subgraph Lib["src/lib"]
        Runner["runner.ts"]
        AtsBridge["ats-bridge.ts"]
        AtsUtils["sources/ats/<br/>15 ATS fetchers"]
        SettingsLib["settings.ts"]
        Scoring["scoring.ts"]
        GeminiLib["gemini*.ts"]
        EmailLib["email.ts"]
    end

    subgraph DB["Supabase Postgres"]
        ats_companies
        raw_jobs
        user_jobs_cache
        user_job_gemini_reviews
        cron_run_lock
        user_settings
        default_settings
        app_config
        user_profiles
        cron_logs_v2
        source_fetch_attempts
        source_schedule_state
        source_schedule_shadow_observations
        ats_submissions
        salary_reports
        tracker_entries
    end

    ExternalATS["Greenhouse / Lever / Ashby / Workable /<br/>Teamtailor / Breezy / SmartRecruiters /<br/>BambooHR / job boards / FAU Jobs RSS"]
    GeminiAPI["Gemini API (per-user key)"]
    SMTP["SMTP"]

    A1 -->|"POST + CRON_SECRET"| CronRoute
    A2 -->|"runs scripts/send-salary-reminders.ts directly"| EmailLib

    CronRoute --> Runner
    Runner --> AtsBridge --> AtsUtils --> ExternalATS
    Runner -->|"upsert"| raw_jobs
    Runner -->|"bump last_cron_at"| app_config
    Runner -->|"log run"| cron_logs_v2

    Pages --> MW --> Dashboard
    Dashboard -->|"settings"| SettingsLib --> user_settings & default_settings
    Dashboard -->|"raw pool"| raw_jobs
    Dashboard --> Scoring
    Dashboard --> GeminiLib --> GeminiAPI
    Dashboard -->|"cache result"| user_jobs_cache
    Dashboard -->|"alert email"| EmailLib --> SMTP

    Settings --> SettingsLib
    Admin --> DB
```

---

## 3. Multi-tenancy model

The core architectural shift on this branch is moving every filtering decision out of
hardcoded constants and into per-user, database-backed settings, while keeping the
**expensive, shared work** (scraping) centralized.

- **One shared raw pool, many personal views.** A single cron job scrapes all active
  companies once and writes to `raw_jobs`. This table is _not_ user-specific — it's the
  shared candidate pool. Each user's dashboard then filters and scores that same pool
  against _their own_ `user_settings` row, producing a personal `user_jobs_cache` entry.
  This avoids re-scraping per user while keeping every user's results fully personalized.

- **Ingestion is role-agnostic.** `processJobs()` (`sources/ats/job-processing.ts`,
  re-exported from `sources/ats-utils.ts`) normalizes each posting — location,
  workplace type, employment types, language clues, work-authorization signals — and
  stamps its pipeline mode (anything resolved as remote lands as `global`). It applies
  no age, role, seniority, or skill filtering. Every job a company posts, of any
  discipline, lands in `raw_jobs`; age and role filtering are entirely downstream,
  per-user decisions made in the SQL fetch and the settings/scoring gates (§5.2, §6).

- **Per-field settings inheritance.** `resolveUserSettings()` (`src/lib/settings.ts`)
  merges `user_settings` over `default_settings`, field by field — a user can override
  just `job_age_days` while still inheriting the admin's `expert_skills` list, etc.
  Pipeline toggles, seniority, keyword lists, and weights are always user-controlled.

- **Per-user AI key.** Each user supplies their own Gemini API key
  (`user_profiles.gemini_api_key`). Gemini filtering, and Gemini token cost, is fully
  attributed to the user who owns the key — there's no shared platform key for the
  filtering step. (The `GEMINI_API_KEY` env var, if present, is described as a fallback
  for admin/default operations only.)

- **Role-based access**, not separate tenants/schemas. There is no per-tenant database
  isolation — all users share the same tables, scoped by `user_id`, with admin operations
  using the service-role client to bypass RLS, and `user_profiles.role` gating `/admin`.

---

## 4. Data model

All tables live in the Supabase `public` schema (see `src/lib/database.types.ts` for the
generated types). Inferred relationships are based on `user_id` / foreign-key-shaped
columns; enforce/verify actual FK constraints and RLS policies directly in Supabase, as
they aren't visible from the TypeScript types alone.

| Table                                   | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Key columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_profiles`                         | One row per authenticated user. Identity, role, Gemini key, onboarding/active flags.                                                                                                                                                                                                                                                                                                                                                                                                                                            | `id` (= Supabase auth user id), `email`, `role`, `gemini_api_key`, `onboarding_complete`, `is_active`, `last_active_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `user_settings`                         | Per-user filtering/scoring overrides.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `user_id`, `uses_defaults`, `expert_skills[]`, `secondary_skills[]`, `bonus_skills[]`, `job_age_days`, `pipeline_local/global`, `seniority_levels`, `junior_keywords[]`, `mid_keywords[]`, `senior_keywords[]`, `staff_keywords[]`, `gemini_filter_prompt`, `scoring_weights` (jsonb), `score_denominator`, `excluded_keywords[]`, `blacklisted_locations[]`, `required_keywords[]`, `email_alerts_enabled`, `search_profile` (jsonb: target locations, workplace/employment types, `source_country_exclusions[]`)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `default_settings`                      | Single-row (`id = 1`) global fallback for every field above. Admin-editable.                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Same shape as `user_settings`, minus `user_id`/`uses_defaults`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `ats_companies`                         | Source-of-truth company list scraped by the cron job.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `id`, `name`, `ats`, `slug`, `country`, `country_flag`, `city`, `pipeline_local/global`, `is_active`, `is_featured`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `ats_submissions`                       | Public-facing inbox of company suggestions awaiting admin review.                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `company_name`, `ats_type`, `slug`, `country`, `status`, `test_result` (jsonb), `reviewed_by`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `raw_jobs`                              | Shared pool of scraped jobs, deduped by `id` (a hash of the job URL). Acquisition lineage columns track first sight, last observation, and substantive revisions; `description_hydrated_at` tracks the last validated SmartRecruiters detail hydration.                                                                                                                                                                                                                                                                         | `id`, `title`, `company`, `location`, `country`, `url`, `description`, `posted_at`, `fetched_at`, `date_unknown`, `is_remote`, `salary`, `mode` (`local`/`global`), `visa_sponsorship`, `source_name`, `ats_type`, posting-level normalization: `source_location`, `country_code` (posting location), `city` (canonical display city from reviewed aliases and structured Greenhouse parsing), `workplace_type`, `employment_types[]`, `work_authorization_status/evidence`, `language_requirements[]/evidence`, `source_country_code` (employer's ATS-source country, from the catalog flag — NULL for country-less sources); lineage: `first_seen_at`, `first_seen_basis` (`observed` \| `legacy_baseline`), `last_seen_at`, `last_seen_run_id`, `content_hash`, `revision_count`, `last_changed_at`; hydration: `description_hydrated_at` (nullable; advanced only after a 2xx SmartRecruiters detail with validated nonempty text)                   |
| `user_emailed_job_candidates`           | Per-user record of jobs already listed in a job-alert email — the at-most-once dedupe for the candidate email (#138). Service-role only (RLS enabled, no policies).                                                                                                                                                                                                                                                                                                                                                             | `user_id`, `job_id` (PK pair), `emailed_at`; FKs cascade with `user_profiles`/`raw_jobs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `user_jobs_cache`                       | One row per user: their fully filtered/scored/Gemini-passed job list, ready to render.                                                                                                                                                                                                                                                                                                                                                                                                                                          | `user_id`, `jobs` (jsonb array of `ScoredJob`), `cached_at`, `raw_pool_version`, `pipeline_log` (jsonb)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `app_config`                            | Singleton (`id = 1`) global state: last cron timestamp + Workable rate-limit state.                                                                                                                                                                                                                                                                                                                                                                                                                                             | `last_cron_at`, `workable_blocked` (jsonb), `workable_budget` (jsonb), `dispatch_cursor` (jsonb)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cron_logs_v2`                          | Append-only audit log of each cron run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `run_id` (nullable; shared identity with `source_fetch_attempts`), `run_at`, `total_fetched`, `duration_ms`, `errors[]`, `warnings[]`, `source_health` (jsonb), `trigger`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `source_fetch_attempts`                 | One immutable fact per selected company×mode fetch task per cron run (#183). Service-role only (RLS enabled, no policies; `select`/`insert` granted to `service_role`, revoked from `public`/`anon`/`authenticated`).                                                                                                                                                                                                                                                                                                           | PK `(run_id, company_id, mode)`; `trigger`, `company_name`, `ats_type`, `slug`, `state` (`selected`/`skipped`/`succeeded`/`empty`/`failed`/`persist-failed`), `selected_at`/`started_at`/`completed_at`, `duration_ms`, `error_class`/`error_message`, `cooldown_blocked`/`budget_exceeded`, `provider_raw_count`/`normalized_count`/`valid_empty_count`, `request_attempts`/`initial_request_count`/`retry_count`/`retry_after_429_count`/`list_request_count`/`page_request_count`/`detail_request_count`/`cache_hit_detail_count`/`request_duration_ms`/`status_class_counts`, `persisted_count`/`upsert_failure_count`/`lineage_enabled`/`new_count`/`changed_count`/`unchanged_count`/`new_de_count`/`new_student_count`/`new_de_student_count`/`partial_persist`/`new_job_ids`/`unpersisted_job_ids`; check constraints enforce state/valid-empty, request/retry parity, id-list parity, facet bounds, partial-persist, and lineage reconciliation |
| `source_schedule_state`                 | Future scheduler state reserved for H (#184 C3 schema, #187 shadow tooling), keyed by source×mode. Service-role only (RLS enabled, no policies; `select`/`insert`/`update`/`delete` plus trigger function execute granted to `service_role`, revoked from `public`/`anon`/`authenticated`). C3 selection and ingestion never read or write it; shadow observation loads it read-only for hypothetical evaluation and never writes it; production selection never reads it. An `updated_at` trigger maintains modification time. | PK `(company_id, mode)`; `next_eligible_at`, `due_class` (`due`/`not_due`/`deferred`/`paused`/`manual_override`/`unknown`), manual override kind/until/reason/set_at, `last_selected_at`/`last_started_at`/`last_completed_at`/`last_success_at`, independent nonnegative `transient_failure_count`/`hard_failure_count`/`low_relevance_count`, `review_state` (`unreviewed`/`watch`/`needs_review`/`reviewed`) + `review_updated_at`, `fairness_cycle_key`, `schedule_score` + `schedule_score_explanation` (jsonb), policy fields `policy_version`/`cadence_class`/`priority_class`/`paused_until`, `created_at`/`updated_at`; indexes on `(due_class, next_eligible_at)` and `review_state`                                                                                                                                                                                                                                                           |
| `source_schedule_shadow_observations`   | Observational shadow-scheduler snapshot recorded per real cron run (#187). Service-role only (RLS enabled, no policies; `select`/`insert`/`update`/`delete` granted to `service_role`, revoked from `public`/`anon`/`authenticated`). Never read by production selection; shadow recording never writes `source_schedule_state`. Collection is disabled independently by `SOURCE_SCHEDULE_SHADOW_ENABLED=false`/`0`/`off`/`no`.                                                                                                 | PK `run_id`; `observed_at`, `policy_version`, `actual_selected_task_keys`, `hypothetical_selected_task_keys`, `hypothetical_core_task_keys`, `hypothetical_background_task_keys`, `core_deferred_count` (≥0), `max_due_lateness_ms` (≥0), `capacity_infeasible`, `due_core_count` (≥0), `due_background_count` (≥0), `selection_snapshot` (jsonb: policy version, generated timestamp, actual-vs-hypothetical comparison, full hypothetical selection), `created_at`; indexes on `observed_at` and `(policy_version, observed_at)`                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `salary_reports`                        | Anonymized community-sourced salary data points.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `user_id`, `role_title`, `years_experience`, `amount`/`original_amount`/`currency`/`usd_amount` (+ legacy `salary_egp`/`salary_usd`), `pipeline`, `reminder_sent_at` — mid-redesign, tracked in #147 (reminder hardening) and #148 (data-model redesign)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `tracker_entries`                       | Per-user kanban-style application tracker.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `user_id`, `job_id`, `job_snapshot` (jsonb), `status`, `notes`, `applied_at`, unique on `(user_id, job_id)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `user_job_gemini_reviews`               | Persistent per-decision Gemini filter cache — a job already judged under the same prompt is never re-sent.                                                                                                                                                                                                                                                                                                                                                                                                                      | `user_id`, `job_id`, `gemini_pass`, `gemini_reason`, prompt-hash scoping (editing `gemini_filter_prompt` invalidates old decisions), unique on `(user_id, job_id)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cron_run_lock`                         | Advisory lock so overlapping cron triggers can't scrape concurrently (`run-lock.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                           | `name`, `token`, `acquired_at`; acquired/released via `jr_acquire_cron_run_lock()` / `jr_release_cron_run_lock()` RPCs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `supabase_migrations.schema_migrations` | Registry of applied migrations: which `supabase/migrations/` versions are live. Kept in sync by `supabase db push` — the canonical apply path (see §12).                                                                                                                                                                                                                                                                                                                                                                        | `version` (PK, = migration filename prefix), `applied_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

### Cache invalidation

`user_jobs_cache.cached_at` is the freshness signal. It's invalidated in three ways:

1. **Globally**, whenever the cron job finishes — it bumps `app_config.last_cron_at`,
   and `isCacheFresh()` compares `cache.cached_at > config.last_cron_at` per user.
2. **Per-user**, when `/api/settings` PATCH succeeds — the row's `cached_at` is forced
   back to `2000-01-01T00:00:00Z` so the next dashboard load always recomputes.
3. **Globally (admin)**, when `/api/admin/defaults` PUT succeeds — every user's cache is
   force-expired in one update, since a shared default change affects everyone using it.

---

## 5. Request flows

### 5.1 Ingestion — scheduled scrape ("the cron job")

```
GitHub Actions (cron.yml, 07:00 + 16:00 UTC)
  → POST /api/cron  (Authorization: Bearer CRON_SECRET)
    → runCronJob() [src/lib/runner.ts]
       1. Load active companies from ats_companies
       2. Load persisted Workable rate-limit state, known Workable descriptions,
          known SmartRecruiters descriptions (paginated raw_jobs read) + reset
          the per-run SmartRecruiters detail budget, and the dispatch cursor
       3. Build one fetch task per (company × enabled pipeline); when
          SOURCE_FETCH_TELEMETRY_ENABLED is on, create one
          source_fetch_attempts draft per selected task and wrap each fetch in
          an AsyncLocalStorage request-telemetry scope
       4. Run tasks against a 270s deadline (fetchAllCompanyJobs) through two
          pools dispatched via Promise.all — Workable companies capped at
          WORKABLE_LANE_COUNT (2), everything else at 8, so a long Workable
          fetch can no longer starve the other ATS types. Tasks not yet
          dispatched when the deadline passes are recorded as skipped instead
          of run; HARD_FETCH_CUTOFF_MS (250s) ceilings how long the phase is
          waited for before aborting in-flight work and moving on with
          whatever's been fetched; the result exposes selectedTaskKeys for
          shadow comparison (§5.7)
       5. fetchCompany() [ats-bridge.ts] dispatches to the right ATS
          fetcher in sources/ats/ (15 ATS types), normalizes
          the result into RawJob (including canonical city and structured
          Greenhouse location parsing, §6.3), exposes rawCount, and flags
          date_unknown jobs
       6. Upsert all jobs into raw_jobs in chunks of 500 through the atomic
          jr_upsert_raw_jobs(p_rows, p_run_id) RPC (src/lib/cron/raw-job-lineage.ts
          hashes substantive content as v1:<sha256>; upsert-raw-jobs.ts reports
          inserted/changed/unchanged, nonPersistedIds, and inputIdToResolvedId;
          runId is the /api/cron lock token; RAW_JOB_LINEAGE_ENABLED=false/0/off/no
          falls back to the plain raw_jobs upsert)
       7. Flush SmartRecruiters description_hydrated_at timestamps only for
          upsert-confirmed persisted ids (char-bounded chunks; non-throwing
          errors appended to run errors)
       8. Reconcile source_fetch_attempts against the upsert report (outcome
          counts, unpersisted ids, new DE/student/DE-student facets), insert the
          attempt facts, and log measured telemetry overhead; telemetry/flush
          failures become warnings/errors without aborting the run
       9. Prune stale raw_jobs unseen for 90 days
      10. Bump app_config.last_cron_at → invalidates every user's cache
      11. Persist Workable 429s, domain counts, and the dispatch cursor
      12. Insert one row into cron_logs_v2 (run_id, duration, errors, warnings,
          per-source health)
      13. Record one observational shadow-scheduler snapshot (§5.7) at the
          run-start timestamp unless SOURCE_SCHEDULE_SHADOW_ENABLED disables it;
          bounded by a 295s deadline guard and 4s timeout, failures/timeouts
          isolated from the run, no change to actual selection/HTTP/upserts/
          cache/email/last_cron_at
      14. Send scan-notification emails (bounded by the email-phase deadline)
```

`/api/cron` accepts both `GET` (Vercel Cron, secret as query param) and `POST` (GitHub
Actions / manual, secret as `Authorization: Bearer`), and is the only state-mutating step
that touches the shared `raw_jobs` pool. **No Gemini calls happen here** — filtering is
deferred to each user's own dashboard load.

**Time budget:** `/api/cron` declares `maxDuration = 300` — the actual ceiling on Vercel
Hobby + Fluid Compute, not something this export raises. The fetch phase gets a 270s
slice of that (`FETCH_TIME_BUDGET_MS` in `runner.ts`), leaving 30s for the upsert/email/
logging steps that run after it. A run that would otherwise blow through 300s and hard-504
instead returns partial results, with the untried companies visible as
`"<company> (<mode>): Skipped — time budget exceeded"` entries in `errors` and
`cron_logs_v2`, rather than disappearing silently.

### 5.2 Per-user dashboard load — "Lazy C" rebuild

This is the core multi-tenant read path, implemented in `/api/dashboard`:

```
GET /api/dashboard
  1. Auth check (getUser())
  2. isCacheFresh(user.id)?
       YES → return user_jobs_cache.jobs immediately (instant)
       NO  → rebuild (50s request deadline inside maxDuration 60):
         a. resolveUserSettings(user.id)  — merge user_settings ⊕ default_settings
         b. Read profile.gemini_api_key server-side (never sent to the client);
            no key → jobs pass this stage unreviewed, flagged gemini_reviewed: false
         c. fetchFilteredRawJobs() [raw-jobs-query.ts] → the
            jr_get_filtered_raw_jobs_for_profile RPC does date, workplace,
            employment-type, source-country (the user's search_profile.
            source_country_exclusions, applied before the 2,000-row cap;
            postings with an unknown source country stay visible) and
            location filtering in SQL and returns a funnel
            (total_fetched, after_date_filter, after_workplace_filter, ...,
            after_source_country_filter, ...)
         d. passesQuickTextCandidate() + passesSettingsGate() +
            passesGlobalModeGate() — the JS precision pass: seniority /
            excluded / required / blacklist / skill-match + global-mode rules
         e. filterJobsWithGemini() — user's own key + custom prompt, batched
            10/call with 300ms pacing, served from the persistent
            user_job_gemini_reviews cache so only not-yet-judged jobs hit the
            API; fails open, and the 50s request deadline bounds the phase
         f. scoreJob() per surviving job — skill match, live recency,
            relocation bonus; total_score ≤ 0 dropped
         g. mergeJobs + per-job search-profile match explanation +
            location_match_status (location-uncertain jobs are held out)
         h. Upsert user_jobs_cache (jobs, pipeline_log, cached_at, raw_pool_version)
  3. Return { jobs, pipeline_log, cached_at, from_cache, settings }
```

The first dashboard load after a cron run is the only slow one — dominated by Gemini
calls for jobs the persistent review cache hasn't judged yet for this user and prompt.
Every subsequent load for that user is a single cache read until either the global pool
refreshes or the user changes their settings.

### 5.3 Settings update

```
PATCH /api/settings
  - Strip any `role` field (server-enforced; role is never client-settable)
  - gemini_api_key → written to user_profiles (separate table from user_settings)
  - onboarding_complete → written to user_profiles
  - Remaining fields → saveUserSettings() [settings.ts], allow-listed field-by-field
  - Force-expire user_jobs_cache.cached_at → next dashboard load recomputes
```

### 5.4 Authentication & route protection

Auth is Supabase Auth via Google OAuth:

```
/login → Supabase OAuth → /auth/callback?code=...
  → exchangeCodeForSession(code)
  → upsert user_profiles (id, email, last_active_at)
       role and onboarding_complete are NEVER set here — DB defaults apply,
       so the only way to grant 'admin' is direct DB access with the service role.
  → redirect to /onboarding (new user) or /dashboard (returning user)
```

Three layers enforce access control:

1. **`proxy.ts`** — runs on every matched path (`/onboarding`, `/dashboard`, `/admin`,
   `/pipeline`, `/salary`, `/settings`, `/tracker`). Validates the session via
   `supabase.auth.getUser()` (never trusts a cached JWT): unauthenticated → `/login`
   (with a `?next=` return path); blocked user (`is_active = false`) → signs out and
   redirects to `/login?error=blocked`; an already-signed-in user hitting `/login` →
   `/dashboard`.
2. **`(protected)/layout.tsx`** — a server-side safety net inside the route group:
   re-checks `getUser()` and `is_active`, renders `AppShell` with `isAdmin` /
   `userEmail` props, and wraps children in `OnboardingGuard` — the client component
   that redirects to `/onboarding` only when `onboarding_complete` is explicitly
   `false`.
3. **`(protected)/admin/layout.tsx`** — redirects any non-admin to `/dashboard`, on
   top of the `/api/admin/*` routes' own `requireAdmin()` checks (§5.5).

`/`, `/login`, and `/submit` are the paths `proxy.ts` treats as public; everything
outside its matcher (landing, `/companies`, `/job/[id]`, `/auth/callback`) bypasses the
proxy — pages needing a session enforce it in their own server layout, and `/job/[id]`'s
data route requires one. `/api/cron` is protected by `CRON_SECRET` rather than session
auth, since it's machine-to-machine.

### 5.5 Admin operations

All `/api/admin/*` routes share a `requireAdmin()` guard (looks up
`user_profiles.role` via the service-role client) and return `403` otherwise:

- `GET/POST /api/admin/companies`, `PATCH/DELETE /api/admin/companies/[id]` — CRUD on the
  scraped company list.
- `GET /api/admin/submissions`, `PATCH /api/admin/submissions/[id]` — review the public
  `/submit` queue. Setting `status: "approved"` on `PATCH` inserts a new row directly
  into `ats_companies` (using the submission's data, or an admin-edited name/slug/ATS
  type) in addition to updating the submission's own `status`/`reviewed_at`/`reviewed_by`.
- `POST /api/admin/test-ats` — live-tests a candidate company's ATS slug via the same
  `fetchCompany()` bridge used by the cron job, without writing to `raw_jobs`; resets the
  SmartRecruiters per-run detail budget per caller before fetching.
- `GET/PUT /api/admin/defaults` — read/update the single `default_settings` row; a
  successful `PUT` force-expires **every** user's cache.
- `GET /api/admin/users`, `PATCH /api/admin/users/[id]` — list users and toggle
  `is_active` only; `role`, `id`, and `email` are explicitly stripped from the payload
  before the update, and an admin is blocked from deactivating their own account. `role`
  is enforced as immutable from the app layer at every entry point (auth callback,
  `/api/settings`, this route) and is additionally backed by an RLS policy — the only way
  to grant `admin` is direct database access with the service-role key.
- `GET /api/admin/student-attribution` — admin-only, read-only student-matching
  attribution report. Resolves `default_settings` through `resolveReportSettings`
  (`settings.ts`) with `GERMANY_PILOT_SEARCH_PROFILE` and labels the report
  `germany_pilot_defaults`; queries `raw_jobs` for enabled pipeline modes with the
  effective-date fresh cutoff applied in SQL (`date_unknown` → `fetched_at`, otherwise
  `posted_at ?? fetched_at`), requests `limit(2001)` to detect truncation, slices to
  2,000 rows, and returns `query: { jobLimit, truncated }` alongside the report. It
  never calls ATS connectors, Gemini, cron, email, or any RPC/write. Report
  breakdowns also include working-student evidence categories and a confident-cohort
  view (§6.2).
- `GET /api/admin/source-yield` — admin-only, read-only frozen source fetch yield report
  from `source_fetch_attempts`. Reads every attempt in the 28-day window in deterministic
  order (`selected_at desc, run_id, company_id, mode`) via `.range` pages of 1,000,
  loads `raw_jobs` posting facts in chunks of 150 for provider-posted-to-first-seen
  latency, and returns the report plus
  `query: { pageSize, attemptsLoaded, truncated: false }`. It makes no writes and is not
  consumed by scheduling or ranking.
- `GET /api/admin/arbeitnow-evaluation` — admin-only, read-only frozen Arbeitnow
  evaluation report (§5.8). Accepts explicit UTC-zoned `windowStart`/`windowEnd` (both
  required together, start ≤ end) or defaults to the trailing 28 days; resolves
  `default_settings` through `resolveReportSettings` for
  `GERMANY_PILOT_SEARCH_PROFILE` and `EMPTY_SEARCH_PROFILE`, loads Arbeitnow rows,
  comparison rows, and cached Gemini reviews via selects only, and returns key-sorted
  JSON via `serializeArbeitnowEvaluationReport`. Invalid windows return `400`; load
  errors return `500`.

### 5.6 Source fetch attempt telemetry

When `SOURCE_FETCH_TELEMETRY_ENABLED` is on (default; `0`/`false`/`off`/`no` disables),
every selected company×mode task gets one `source_fetch_attempts` fact keyed
`(run_id, company_id, mode)`. `runId` is shared with `cron_logs_v2.run_id`.

- **Lifecycle/state:** drafts start `selected`; tasks skipped by the time budget are
  `skipped` (`duration_ms` null, `budget_exceeded = true`, `error_class =
skipped_time_budget`); started tasks settle as `failed` (classified `error_class`,
  including `aborted` for signal aborts), `empty` (`valid_empty_count = 1`, never treated
  as failure/abort), or `succeeded`, and after the upsert a `succeeded` row with
  unpersisted jobs becomes `persist-failed` (with `partial_persist` when some rows
  persisted).
- **Reconciliation:** for lineage-enabled writes, `new + changed + unchanged =
persisted` (constraint-enforced); outcomes resolve through
  `inputIdToResolvedId` for legacy IDs, cross-chunk duplicates prefer `inserted` over
  `changed` over `unchanged`, and a canonical posting shared across tasks is counted new
  once (other tasks count it persisted/unchanged). Jobs returned but not persisted are
  excluded from new yield and listed in `unpersisted_job_ids`; `upsert_failure_count`
  equals that list length. Lineage-disabled runs keep `lineage_enabled = false` without
  fabricated outcome/facet counts.
- **Facets:** `new_de_count`, `new_student_count`, and `new_de_student_count` are
  computed from persisted `inserted` rows using `country_code = DE` and the existing
  student-evidence classifier (no live Gemini or per-user filtering). Response
  `fetched` remains response volume; new yield means persisted new rows.
- **Request telemetry:** `request-telemetry.ts` uses an `AsyncLocalStorage` collector
  scoped per company×mode task. Shared `safeFetch` and Workable's separate wrapper
  record every actual attempt (initial + 429 retries) with request kind (`list`, `page`
  via `page > 1` / `cursor` / `offset > 0`, `detail` via SmartRecruiters/BambooHR/Workable
  URL shapes, or explicit Workable kind), status class
  (`2xx`/`3xx`/`4xx`/`5xx`/`429`/`network`/`aborted`), and attempt duration; cache-hit
  detail counts cover Workable known descriptions and SmartRecruiters reused fresh
  descriptions. Constraints enforce `request_attempts = initial + retry = list + page +
detail` and `retry_after_429_count <= retry_count`.
- **Report:** `source-fetch-telemetry-report*.ts` freezes rolling 7/28-day windows at a
  snapshot timestamp, reporting per-task and summary yields (new relevant rows per
  attempt/request), last attempt, trailing empty/error streaks, started-task duration
  summary, and provider-posted-to-first-seen latency (excluding `date_unknown` and
  missing timestamps with counts). `GET /api/admin/source-yield` (§5.5) is the only
  delivery path; no scheduler or ranking consumes it.
- **Failure handling/rollback:** telemetry flush failures are caught and surfaced as
  warnings/`source_attempt_telemetry` metrics (`enabled`, `attempt_count`, `db_ms`,
  `overhead_ms`, `logging_ms`) without breaking scraping. Migration headers document
  rollback: drop the standalone `source_fetch_attempts` table without affecting scraping
  or cursor state; `cron_logs_v2.run_id` may remain or be dropped.

### 5.7 Source schedule state, shadow scheduler, and frozen baseline reports

The active catalog may be narrowed explicitly for a focused student-market ingestion
policy by `scripts/curate-student-sources.ts`. The script derives the focus set from
stored working-student evidence and adds the study-specific `Arbeitnow` and `FAU Jobs`
boards. It has a dry-run default, a 40-active-source safety cap, null/blank evidence
handling, and no ability to reactivate previously paused companies. Evidence is loaded
in pages with no 1,000-row cap. Apply mode holds the existing cron lock across catalog
revalidation and conditional activation updates, refuses any drift, writes an ID-only
backup before writes, and rolls back only IDs confirmed changed. Backup paths are
included in both ordinary and rollback failures; restore flags and UUIDs are validated
before writing. `--restore <backup-file>` re-enables those paused companies; raw jobs,
settings, profiles, cache semantics, and the cursor implementation are not otherwise
changed. The focused set is evaluated when the operator applies it, not on each cron
run, so repeat dry runs are idempotent. See
`docs/solutions/features/2026-12-30-focused-student-acquisition.md`.

`source_schedule_state` (§4; migrations `20261230150000_source_schedule_state.sql` and
`20261230155000_source_schedule_state_hardening.sql`) reserves per-`(company_id, mode)`
scheduler state for future scheduler work H: due class/next eligible time, manual
overrides, last selected/started/completed/success timestamps, independent transient/
hard/low-relevance counters, review state, fairness cycle key, schedule score and
explanation, and policy fields (`policy_version`, `cadence_class`, `priority_class`,
`paused_until`). The hardening migration adds the `updated_at` touch trigger and an
explicit `service_role` delete grant. C3 selection and ingestion never consult the
table: dispatch-cursor order, cursor rotation, bounded batching, upserts, cache, email,
and dashboard behavior are unchanged. `schedule-state-selector-never-reads.test.ts`
enforces this statically and at runtime: every non-test `src` file except the baseline
report modules/script (`src/lib/source-baseline-*`,
`src/scripts/source-baseline-report.ts`), `src/lib/source-schedule-shadow-store.ts`,
`src/scripts/source-schedule-shadow-report.ts`, and `src/lib/database.types.ts` must
not contain the `source_schedule_state` literal; selector files (`src/lib/cron/*.ts`,
`runner.ts`, `ats-bridge.ts`, `/api/cron/route.ts`) must not import baseline-report
modules and, except `runner.ts`'s observational recorder import, must not contain
`source-schedule-*`; `loadDispatchCursorFromDB` touches only `app_config`, and
`buildScheduledTasks`/`sortAndRotateTasks`/`recordDispatchCursor`/
`fetchAllCompanyJobs` keep catalog order/rotation with zero DB access to the table.
No production scheduler reads `source_schedule_state` or shadow observations.

Frozen baseline reports are built by pure `src/lib/source-baseline-*.ts` modules and
run read-only through `src/scripts/source-baseline-report.ts`:

- **CLI/window:** `--window-start` and `--window-end` are required and must carry an
  explicit UTC zone (`Z` or numeric offset), normalized to UTC ISO; `--dry-run` prints
  the frozen window/query plan without querying or writing files; `--output` writes the
  exact JSON (stdout always receives it). `generatedAt` defaults to `window.end` so wall
  clock drift cannot change a saved report.
- **Frozen metadata:** report/output/query versions, `readOnly: true`, inclusive frozen
  UTC window, exact query definitions and SQL literals for `source_fetch_attempts`,
  referenced `raw_jobs` posting facts, and the `ats_companies` catalog; legacy exclusion,
  rotation, facet, and historical-context definitions; `snapshot.inputsDigest`
  (SHA-256 over in-window attempts, referenced posting facts, and canonical catalog)
  with immutable/mutable field lists and a reproducibility note; historical 33-run
  snapshot context is labeled as repeated response stock, never a causal baseline.
- **Metrics:** attempt/state/mode/request totals and reconciliation deltas; confirmed
  new counts only from `raw_jobs.first_seen_basis = 'observed'` with non-null valid
  `first_seen_at` (legacy rows excluded even if marked or referenced in `new_job_ids`),
  plus new DE/student/DE-student facets via `normalizeCountryCode` and the existing
  student-evidence classifier; first-seen latency quantiles/buckets with date-unknown,
  missing-date, legacy, null-first-seen, and missing-posting exclusion counts; last
  attempt age/state cohorts, trailing empty/error streaks; per-source rows including
  catalog membership; new-source cohort and background discoveries by mode/source;
  catalog/orphan insights.
- **Cursor-rotation reconstruction:** canonical tasks are active catalog entries sorted
  by `created_at asc`, `id asc`, local before global. The first in-window run infers its
  cyclic start from the longest contiguous attempt set; later runs resume after the last
  contiguous started task; a segment closes only at a canonical end→start wrap, so a
  skipped mid-batch task does not create a false rotation or advance past the skipped
  task. A rotation is complete when every canonical task started at least once inside
  the segment; attempted keys absent from the current active catalog are reported as
  orphans.
- **Evidence gate:** `evidenceGate.met` requires at least one in-window attempt, ≥14
  days of frozen window, and ≥4 complete cursor rotations; unmet reasons are explicit.
  Production probe at merge showed `source_fetch_attempts` 0 rows/runs and `raw_jobs`
  0 observed / 23,326 `legacy_baseline`, so the gate is unmet and #184 remains open On
  Hold. Rollback for the table is `drop table if exists public.source_schedule_state`;
  the hardening trigger/function can be dropped and the delete grant revoked.

**Shadow scheduler policy (#187):** pure `src/lib/source-schedule-*.ts` modules
implement the observational `shadow-hybrid-v1` policy fixture over active catalog
tasks (`pipeline_local`/`pipeline_global` preserved per mode, sorted by
`created_at`, `id`, local before global). Ranking and scheduling use
`next_eligible_at` and rolling persisted-new yield per valid attempt/request over the
last 20 valid samples — never response totals/counts or employer HQ. Classification
separates due/lane/cadence/health/paused/review state; `selectShadowSchedule()`
allows 40 slots per run (32 core + 8 reserved background, 12h focus / 24h watch),
selects only due, unpaused, non-review-held candidates in each lane, spills unused
core slots to background without exceeding 40, keeps 8 background exploration slots
available even when 41+ core sources are due, orders background never-attempted FIFO
by `created_at`/fairness/stable key then attempted by eligibility/fairness/key, and
checks a nominal 64 core slots/day capacity (two runs/day) where explicit pins over 32/run or
due core demand over 64/day surface `capacity_infeasible`, `core_deferred_count`,
and `max_due_lateness_ms`. Staggered due times use deterministic SHA-256 jitter
(max 15 minutes). Transitions keep valid-empty (a completed valid sample), transient
backoff (30m exponential capped 6h), hard/config failure (review at 2), and
persistence-failure paths separate; low-relevance demotion happens only after 3
valid samples and recovers to focus on `newCount > 0` while preserving explicit
focus/watch cadence. Skipped/unstarted attempts do not advance fairness/cycle state.
`SOURCE_SCHEDULE_SHADOW_ENABLED` (default on; `0`/`false`/`off`/`no` disables all
shadow DB access).

**Observational recording (#187):** every real cron run keeps its existing
cursor-selected 40 tasks, HTTP work, upserts, cache, email, and `last_cron_at`
unchanged. `fetchAllCompanyJobs` exposes `selectedTaskKeys`; before the email phase
(after `cron_logs_v2` insertion), `runner.ts` invokes the recorder at the run-start
timestamp behind a 295s deadline guard and a 4s timeout. The recorder loads
`source_schedule_state`, `source_fetch_attempts`, and `ats_companies` through
paginated `.range` loops, excludes the current `runId` attempts so evaluation uses
pre-run state, and runs independently of telemetry collection. It inserts one
`source_schedule_shadow_observations` row (§4; migration
`20261230160000_source_schedule_shadow_observations.sql`, rollback `drop table if
exists public.source_schedule_shadow_observations`) containing actual/hypothetical/
core/background task keys, deferral/lateness/capacity/due counts, and a
`selection_snapshot` with actual-vs-hypothetical overlap/only keys and the full
hypothetical selection. It never writes `source_schedule_state`; load/insert errors,
throws, and timeouts are caught/logged and cannot change run results or mutations.

**Shadow evidence report (#187):** read-only CLI
`src/scripts/source-schedule-shadow-report.ts` (`--window-start`/`--window-end`
required with explicit UTC zone, `--output`, `--dry-run`) selects only
`source_schedule_shadow_observations` and `ats_companies`, freezes the UTC window
(`generated_at` defaults to window end), and reports per-observation actual-vs-
hypothetical comparisons plus aggregate totals, max deferral/lateness, capacity-
infeasible run count, due counts, rotation coverage over actual selected keys
(contiguous observation segments covering every active canonical catalog task), and
an evidence gate requiring ≥7 days, ≥1 complete active-catalog rotation, and ≥1
observation/comparison. The evidence gate always reports
`production_activation_authorized: false` and `evaluation_status: "on_hold"`, and
the report always sets `production_scheduling_enabled: false`; production activation belongs to #189 and
requires separate Kimi/owner approval. At merge the production probe still showed
0 `source_fetch_attempts` / 0 observed `raw_jobs` / 23,326 `legacy_baseline`, so
#187 remains open On Hold pending the C3 baseline, one complete rotation, and seven
days of shadow observations.

### 5.8 Arbeitnow frozen evaluation report

`src/lib/arbeitnow-evaluation-*.ts` implements a pure, read-only evaluation report for
the Arbeitnow pilot, shared by `GET /api/admin/arbeitnow-evaluation` (§5.5) and the CLI
`scripts/arbeitnow-evaluation-report.ts` (strict whitelisted `--window-start`,
`--window-end`, `--labels` arguments; explicit UTC zone; fallback Gemini prompt and
scoring-weight parity; prints key-sorted JSON). It never modifies the connector,
pagination, cadence, terms, or notifications, and its `readOnly` block records zero
database writes, connector fetches, and live Gemini calls.

- **Window and loader:** inclusive UTC `raw_jobs.fetched_at` window for
  `ats_type='arbeitnow'`, `snapshotAt`/`effectiveFreshAsOf = windowEnd`; comparison
  rows select non-Arbeitnow `raw_jobs` (including null `ats_type`) in the same window
  via paginated selects with 5,000-row caps and truncation metadata. Query metadata
  records columns, filters (including enabled pipeline `modes`), order, limits,
  progress, and cached-review settings.
- **Cached Gemini only:** reviews are read from `user_job_gemini_reviews` columns
  `job_id`/`gemini_pass`/`gemini_reason`/`prompt_hash` for the Germany-pilot prompt
  hash, aggregated across all users; pass/fail conflicts are omitted and counted, IDs
  are chunked by encoded length (5,600-char budget) plus page/row caps (5,000 rows,
  1,000/page), and only explicit cached decisions are used. Missing cached decisions
  leave `gemini_cached`/`scored`/`displayed` null with `missing_cached_gemini_decisions:<n>`;
  live Gemini is never called.
- **Gate accounting:** profile stages run `fetched_window → effective_fresh →
after_workplace_filter → after_employment_filter → after_source_country_filter →
after_location_filter → quick_text → after_settings_filter → after_global_mode →
pre_gemini → gemini_cached → scored → displayed`, applying enabled pipeline modes
  from `effective_fresh` onward. Workplace/employment/source-country/location
  predicates mirror `jr_get_filtered_raw_jobs_for_profile` (unknown workplace, empty
  employment types, null source country, and unresolved country remain visible;
  location uses case-insensitive trimmed city equality, UK→GB preferred codes,
  country-wide on-site/hybrid, and remote-countrywide rules; canonical city aliases are
  applied at ingestion/profile save, not alias-matched by the report gate). Post-gate
  scoring uses `scoreJob(..., windowEnd)`, `total_score > 0`, `mergeJobs`, and the
  confirmed-location display filter when the profile pins locations.
- **Report sections:** unique/fetched slugs, enumeration batches/gaps/oldest age,
  effective freshness with `date_unknown`/`posted_at_missing` (`fetched_at_fallback`)
  provenance, employment evidence distinctions (title-explicit vs provider/stored-tag
  presumed vs body-only uncertain vs uncertain assistant vs broad internship/part-time
  vs none), resolved-DE/unresolved-country/other regions and Erlangen–Nürnberg canonical
  cities (`Erlangen`/`Nürnberg`/`Fürth`/`Buckenhof`), distinct employer/title/pair/
  exact-key counts, exact duplicate candidates (normalized company + normalized title +
  canonical city identity only; alternate links and primary employer-ATS provenance
  preserved; no fuzzy merge/delete; older 39 overlap marked lower-bound snapshot, not
  merge target), manual audit sample ≤50 with optional labels/precision/uncertain
  fraction, fractions with only valid denominators (`ofFetched`, `ofEffectiveFresh`,
  `ofResolvedDe` as applicable, otherwise null), and a decision summary requiring an
  owner continue/stop choice. Pre-cohort production probe facts live in the changelog
  and solution writeup; the 2–4 week cohort gate is unmet and #186 remains open On
  Hold.

---

## 6. Filtering & scoring pipeline

Implemented across `scoring.ts`, `settings.ts`, and `gemini.ts`, run once per user per
dashboard rebuild, cheapest filter first so Gemini only ever sees jobs that already
survived the free stages:

1. **Date gate** — jobs older than the user's `job_age_days` are dropped in the SQL RPC
   itself (`jr_get_filtered_raw_jobs_for_profile`), together with workplace,
   employment-type, source-country and location eligibility; `passesDateGate` in
   `scoring.ts` is the unit-tested predicate the SQL mirrors. Jobs with no parseable
   posted date (`date_unknown`) age from `fetched_at` instead of being treated as
   permanently fresh.
2. **Settings gate** (`passesSettingsGate`) — regex-based, all driven by the user's
   resolved settings, never hardcoded:
   - **Seniority gate**: checks if the job's title matches any seniority
     keyword (junior/mid/senior/staff) and whether that level is in the user's
     selected `seniority_levels`. Matching is title-only — description mentions of
     `senior`/`staff`/`lead`/`architect`/managers never veto a title; unlabelled
     titles pass through, genuine unselected seniority titles fail, and the display
     badge and attribution evidence use the same title-level matches. The user
     selects which levels they want in `/settings`.
   - **Excluded keywords** — reject if the title matches any (word-boundary regex).
   - **Required keywords** — reject unless title+description+location matches at least
     one (falls back to `expert_skills` if the user hasn't set explicit required
     keywords).
   - **Blacklisted locations** — reject if title/description/location matches (e.g.
     specific countries, "no visa sponsorship," "must be a US citizen").
   - **Skill match floor** — reject if zero expert _or_ secondary skills are found in
     the description at all.
3. **Gemini gate** (`filterJobsWithGemini`) — batches of 10 jobs sent to the user's own
   Gemini key with their custom evaluation criteria (`gemini_filter_prompt` — criteria
   only; the JSON response contract is fixed and code-owned, appended at call time, not
   stored in user-editable text). A persistent decision cache
   (`user_job_gemini_reviews`, keyed by `(user_id, job_id)` and scoped by a hash of the
   prompt) means only jobs never judged under the current prompt are actually sent; 300ms
   pacing sits between batches and both are clamped to the request's remaining review
   budget. Users without a key skip this stage — jobs pass with
   `gemini_reviewed: false`. Each job is identified to Gemini by its position in
   the batch (`idx`), not its database id — short integers round-trip reliably, long
   composite ID strings don't. **Fails open**: if a batch errors, every job in it passes
   rather than being silently dropped; any job whose `idx` Gemini's response doesn't
   address, or returns invalid/duplicate, also defaults to pass — but this is now logged
   loudly (`console.error` with the raw response attached), not silent.
   - Model fallback queue: `gemini-3.5-flash` → `gemini-3.1-flash-lite-preview` → `gemini-2.5-pro` →
     `gemini-2.5-flash` → `gemini-2.5-flash-lite`. Auth errors
     (invalid key) abort immediately rather than cycling models; other errors (429,
     unsupported model, server error) advance to the next model in the queue.
4. **Scoring** (`scoreJob`) — applied to everything that survived stage 3:
   - `skill_match_score`: expert skill hits worth 3 points, secondary worth 1, normalized
     against `score_denominator` and capped at 100.
   - `recency_score`: always computed live from the current clock (`100 − (ageDays/7)×100`,
     floored at 0) — never frozen at insert time, so it decays correctly even for cached
     jobs.
   - `relocation_bonus`: 100 if the job mentions relocation/visa sponsorship/work permit,
     or is explicitly flagged `visa_sponsorship`.
   - `total_score = skill×w_skill + recency×w_recency + relocation×w_relocation`, with
     user-configurable weights (`scoring_weights`, auto-normalized to sum to 1).
   - **Bonus skills** (e.g. Docker, AWS) are matched and shown but never affect the score.
5. **Merge/dedupe** (`mergeJobs`) — drops any job with `total_score ≤ 0`, dedupes by job
   `id`, keeps the newer `fetched_at` on conflict, sorts descending by score.

### 6.1 Gate attribution and read-only report

The same gate definitions also power a pure diagnostic API (matching behavior and gate
order are unchanged):

- `src/lib/quick-text-match.ts` holds the shared quick-text helpers imported by
  `dashboard-route.ts`; `scoring.ts` exports the whole-word matcher and
  `getMeaningfulKeywordMatches` (the boilerplate-window/breadth rule).
- `student-attribution-types.ts` defines `MATCH_GATE_ORDER`
  (`quick_required → quick_skill → exact_seniority → title_exclusions →
meaningful_required → blacklist → meaningful_skills → global_region`) and the typed
  attribution shapes.
- `student-attribution.ts` exposes `evaluateJobAttribution(job, settings, options?)`:
  independent failure bitset plus per-gate `applicable/passed/failed/matchedTerms`,
  first sequential failure (or `null` when all gates pass), location outcome, and
  `studentEvidence` from persisted `raw_jobs.employment_types` provenance plus
  `workingStudentEvidence` evidence classification (§6.2). Seniority evidence
  (`matchedSeniorityLevels`, `exact_seniority.matchedTerms`) is title-derived (§6).
- `student-attribution-cohort.ts` aggregates a cohort with independent failure counts and
  sequential first-failure counts kept separate (`sequentialReconcilesTotal`); the two
  counter families are never summed.
- `student-attribution-report.ts` builds a reproducible timestamped report
  (`fetched → effective_fresh → resolved_de → location_stage → pre_gemini → gemini →
scored_final`, aggregated by ATS/source/country/student evidence/working-student
  evidence/employment types, plus `workingStudentConfidentCohort` and
  `evidenceProvenance.studentConfidenceEvidence =
"employment-evidence.classifyStoredEmploymentEvidence"`).
  `scoreJob` accepts an optional frozen `now` so saved reports do not drift with later
  ingestion; the Gemini and scored-final stages stay `null` with `unknownReason` unless
  decisions are supplied. Report JSON excludes settings arrays, Gemini keys, and user or
  profile identifiers.

The admin route in §5.5 is the only delivery path for this report today.

### 6.2 Employment evidence and working-student confidence

`src/lib/employment-vocabulary.ts` holds the table-driven vocabulary;
`employment-evidence.ts` classifies each posting from three separate sources — provider
ATS metadata, title/role-heading evidence, and body text:

- **Heading extraction:** title plus markdown/HTML headings and role labels
  (`Position`/`Role`/`Job Title`/`Title`/`Stellenbezeichnung`/`Berufsbezeichnung` in the
  first 12 lines). Candidate headings must be ≤ 90 characters, contain no `.!?;`, and
  not be sentence/clause text (English/German non-role words rejected); accepted
  headings are stripped from the body source so a heading match is not double-counted
  as body evidence.
- **Vocabulary:** `Werkstudent` forms (`:in`, `/in`, `*in`, `en`),
  `Werkstudentenstelle`/`Werkstudententätigkeit`, `Werkstudierende:r`,
  `working student`/`working-student`/`working_student`, `Workingstudent`,
  `student worker`, `student employee`; uncertain assistant terms (`studentische`/
  `wissenschaftliche Hilfskraft`, combined slash/oder form, `HiWi`). Other employment
  types (`part_time`, `full_time`, `internship`, `mini_job`, `apprenticeship`,
  `contract`, `temporary`, `freelance`) use table-driven rules across all sources, with
  `working_student` ordered first in the multi-label result.
- **Evidence categories:** `provider_metadata_confirmed` and
  `title_or_heading_confirmed` are confident and tag `working_student`;
  `body_only_uncertain` records body mentions without promoting a generic junior role;
  `assistant_role_uncertain` keeps Hilfskraft/HiWi roles untagged unless contract status
  is explicit; `stored_tag_provider_presumed` is the stored-tag reconciliation view of
  an existing `working_student` tag with no local title/body signal (confident so the
  stored tag is preserved); `none` otherwise. Body-only mentions never promote
  `working_student`; `Praktikum` alone and generic Teilzeit do not become working-student
  evidence.
- **Writing/reporting/repair:** `job-normalization.ts` `inferEmploymentTypes(
providerMetadata?, title?, description?)` delegates to
  `classifyEmploymentEvidence`. `student-attribution.ts` exposes
  `workingStudentEvidence` (including `storedTaggedWorkingStudent`, matches,
  body-only/assistant matches, role headings) and the report aggregates
  `byWorkingStudentEvidence` / `workingStudentConfidentCohort` /
  `studentConfidenceEvidence`. `scripts/backfill-employment-evidence.ts`
  (`pnpm run backfill-employment-evidence`) reuses `classifyStoredEmploymentEvidence`,
  defaults to dry run, requires `--apply` to write reconciled `employment_types`,
  skips rows with unknown employment-type strings, and reports category counts — no
  duplicated SQL term list exists.

### 6.3 Canonical city identity and structured Greenhouse locations

`country-data.ts` holds the reviewed city identity data (`CITY_COUNTRIES` plus
`CANONICAL_CITY_ALIASES` and `ALIAS_CITY_COUNTRIES`), and `city-normalization.ts`
provides `canonicalizeCityName`, `resolveKnownCityCountry`, and `cityIdentityKey`.
Reviewed aliases fold diacritics, case, and whitespace to one canonical display
identity (e.g. `Nuremberg`/`Nürnberg` → `Nürnberg`, `München`/`Munich` → `Munich`,
`Köln`/`Cologne` → `Cologne`, `Bangalore`/`Bengaluru` → `Bengaluru`, `São Paulo`
variants); unknown cities keep trimmed/collapsed text and unknown-city identity keys
preserve diacritics (`Münster` ≠ `Munster`). `job-normalization.ts` emits canonical
cities and `search-profile.ts` canonicalizes and dedupes saved profile cities by
identity, while `search-profile-match.ts` and `student-attribution.ts` compare
canonical identities — so the existing SQL equality semantics match both sides with
no SQL alias list or migration.

Greenhouse's six-field pipe address form (`office | street | postal | locality |
country | region`) is parsed only when the record is single (no `;` multi-location
separator), has exactly six fields, provides office/locality/country plus street or
postal, has a plausible letter-leading postal pattern, has a locality consistent
with the structured country (city-states allowed when the country matches), and has
a resolvable structured country. The city comes from the structured locality
(canonicalized); country comes from the structured country only; raw `location` and
`source_location` stay intact. Malformed or multi-location pipe records return city
null while preserving country/text fallback, and unstructured polluted labels such
as `DE Fürth 320` remain unresolved rather than guessed.

`location-repair.ts` plans idempotent repairs with the real normalizer: structured
Greenhouse rows recompute full location identity from structured evidence, other
rows canonicalize only an existing city alias without rewriting stored country
fields, and unresolved-country rows remain untouched. `scripts/backfill-city-normalization.ts`
(`pnpm run backfill-city-normalization`) scans `raw_jobs` in id-ordered 500-row
batches, defaults to dry run with country/city transition summaries and before/after
samples, and requires `--apply` to write in id chunks; canonical posting IDs are
preserved. Production backfill applied: 23,326 scanned, 788 affected, 22,538
unchanged, immediate post-apply dry run affected 0, `city='Nürnberg'` 20 /
`city='Nuremberg'` 0, the structured Fürth row repaired, and unresolved-country rows
untouched.

---

## 7. ATS ingestion layer

Fifteen independent ATS fetchers live in `src/lib/sources/ats/` — Greenhouse,
Lever, Ashby, Workable, Teamtailor, Breezy, SmartRecruiters, BambooHR,
Remotive, RemoteOK, Himalayas, Arbeitnow, WeWorkRemotely, Working Nomads, and
FAU Jobs — each returning a normalized `Job[]`; `ats-utils.ts` re-exports them
as the stable facade. Remotive, RemoteOK, Himalayas, Arbeitnow, WeWorkRemotely,
and Working Nomads are job boards rather than per-company ATSes: one catalog
row each (Worldwide `🌍` flag, so `source_country_code` stays NULL and board
listings never get an HQ chip or source-country toggle) dispatches the whole
public feed, each listing's own company becomes the job's `company`, and
`source_name` stays the board name — the source mention the feeds' terms
require, alongside the listing URL linking back to it. RemoteOK's feed starts
with a legal-notice element that the fetcher filters out, and its listings carry
region strings handled by the normalizer's region guards. Himalayas' feed is
cursor-paginated, so the fetcher walks at most five pages (the 100 most recently
updated listings) with 300 ms pacing between pages, dedupes by `guid`, drops
listings past `expiryDate`, keeps `applicationLink` verbatim (including
`utm_source=api`) as the apply URL, and derives a compact slug-based id from the
guid URL. Arbeitnow's feed is page-numbered (300/page), so the fetcher walks at
most three pages (the 900 newest listings) with 300 ms pacing, dedupes by slug
(fallback url), skips malformed entries, and maps `job_types` through the
employment-type normalizer. WeWorkRemotely serves one all-jobs RSS feed (~100
items, TTL 60): the fetcher caps the body at 2 MB, scans items/tags linearly
without an XML dependency, decodes entities/CDATA, drops expired items, splits
the `Company: Role` title, maps an unrestricted `Anywhere in the World` region
to "Worldwide" (ignoring the company-HQ state field) and restricted regions to
region + country, and derives compact slug ids from `weworkremotely.com` guids.
Working Nomads serves its full exposed list (~35 entries) in one JSON response:
the fetcher makes one bounded request, skips malformed entries, dedupes by the
numeric id in the `/job/go/<id>/` url, and appends `Category:`/`Tags:` lines to
the stripped description. FAU Jobs is a single-employer feed source with one
catalog row (`FAU Jobs`, Germany / DE flag, global pipeline): its fetcher pulls
`GET https://www.jobs.fau.de/jobs/feed/` (public WordPress RSS 2.0, ~32 items,
single page, 2 MB cap) once per cron run and is deliberately **feed-only** —
items carry only title, link, guid, and `pubDate` (company "FAU", `source_name`
"FAU Jobs", location empty → "Unknown location", empty description, no
workplace/employment/salary guess, no HTML detail-page fetch and no wp-json /
anti-bot bypass), so matching is title-only and older feed items are included.
SmartRecruiters (`smart-recruiters-detail.ts`, `smart-recruiters-hydration.ts`,
`smart-recruiters.ts`, `known-jobs.ts`) enumerates the postings endpoint
`GET https://api.smartrecruiters.com/v1/companies/{slug}/postings` (documented
`ListResult` contract; the live API caps pages at 100 items) with a guarded offset
walk and hydrates descriptions from detail refs under
`https://api.smartrecruiters.com/v1/companies/` (other origins rejected as `schema`
without a request):

- **List walk (#188):** every page requests `limit=100` and `offset=<cursor>`;
  `totalFound`/`limit`/`offset` must be strict integers and every `content` entry must
  carry string `id`/`name`/`ref` (otherwise malformed page). The walk advances by the
  server-confirmed returned count (never requested limit), dedupes provider IDs, tracks
  unique `listed` vs raw `returned`, and stops at 100 pages (10,000 postings). States are
  `complete`, `deferred` (`reason=paging-disabled` when rollback stops after page one),
  or `partial` with reason; any malformed page, empty page before `totalFound`,
  cursor mismatch/non-advancing, changing `totalFound`, overshoot, duplicate/no-progress
  page (zero new IDs), abort/deadline, or page cap returns `ok:false`, `jobs: []`, no
  detail requests, and leaves known data untouched — enumeration failure stays distinct
  from hydration failure. Rollback `SMARTRECRUITERS_PAGING_DISABLED` (`1`/`true`/`on`/
  `yes`, parsed at call time) returns to first-page enumeration while preserving parsing,
  reuse, timestamps, stale fallback, and budgets.
- **Hydration parsing (#178):** strict `JobAdSection` `{ title, text }` contract in
  priority order (jobDescription → qualifications → additionalInformation →
  companyDescription), preserving section labels and stripping HTML. List/detail payloads
  are strictly validated; detail failures classify as `network`/`http`/`json`/`schema`/
  `blank`. Employment type objects (`{ id, label }`) normalize via label/id;
  `location.remote`/`location.hybrid` map to `workplaceType` when no explicit
  `workplaceType` exists (fresh-description reuse depends only on
  `description_hydrated_at`, not these metadata fields).
- **Freshness/reuse (#185):** `raw_jobs.description_hydrated_at` advances only after a
  2xx detail with validated nonempty text and is preserved on reuse/failure/blank. A
  stored description is fresh iff nonblank with a valid non-future age under 7 days;
  the exact 7-day boundary, future/expired/null/invalid age, blank, unseen, and
  failed-hydration postings hydrate. Reuse still rebuilds raw input from current list
  metadata before `processJobs`. Due jobs order unseen/blank newest-first by
  `releasedDate`, then expired oldest-first by hydration timestamp (provider-id
  tiebreak). Detail requests are bounded at `min(listed, 100)` per company and 100 per
  run with concurrency 5 and 500 ms inter-batch pacing, preserving `safeFetch` host-lane/
  stagger/abort semantics; overflow defers unseen jobs or keeps known nonblank text as
  explicit stale fallback (`ageStarved` counts expired jobs left stale without a failure
  reason). Blank output never replaces known text and a batch with nothing hydrated/reused/
  stale returns `ok:false`. Known state loads from `raw_jobs` in 1,000-row pages ordered
  by `id`, keyed by canonical `raw_jobs.id` (`smartRecruitersDescriptionKey` via
  `canonicalPostingId`); a failed page clears the cache to fail safe by hydrating.
  The runner resets the per-run detail budget and flushes timestamps only for
  upsert-confirmed persisted IDs in char-bounded (5,600 encoded characters) `.in()`
  chunks; failed chunks stay pending for retry and errors are appended to run errors
  without aborting. Rollback `SMARTRECRUITERS_REUSE_DISABLED` (`1`/`true`/`on`/`yes`)
  disables reuse skipping while preserving parsing, timestamps, stale fallback, and
  nonblank safeguards.
- **Warnings/health:** `FetcherResult.warnings` carries list walk
  `listed`/`returned`/`total`/`pages`/`state`/`reason` plus hydration `listed`/
  `hydrated`/`staleFallback`/`failed`/`deferred`/`blankInvalid`/`cacheReused`/
  `budgetDeferred`/`detailRequests`/`due`/`dueNew`/`dueStale`/`ageStarved` and
  per-reason counts. Request cost is `P + N + S + F` (list pages plus new/blank, due
  stale, and retry/failure detail attempts bounded by the budgets above). Canaries:
  Lendi cold 1 list + 70 detail requests, revisit 1 list + 0 detail
  (`cacheReused=70`); Ramboll 12 list + 100 detail requests, `rawCount=1150`,
  `jobs=100`, `deferred=1050`, `budgetDeferred=1050`, warning
  `listed=1150 returned=1150 total=1150 pages=12 state=complete`. Reused fresh
  descriptions record C2 cache-hit detail telemetry (§5.6).
  Shared concerns handled across these files:

- **Relative date parsing** (`parseRelativeDate`) and **posting-level normalization**
  (`job-normalization.ts`: `normalizePostingLocation`, `inferWorkplaceType`,
  `inferEmploymentTypes`, `extractLanguageClues`, `detectWorkAuthorizationSignal`)
  applied uniformly across sources; `normalizePostingLocation` emits canonical cities
  and parses strict Greenhouse structured pipe locations (§6.3), and `greenhouse.ts`
  keeps the raw structured location in `location`/`source_location`.
- **HTML stripping** (`stripHtml`) and a bounded **`safeFetch`** (45s per-attempt
  timeout, 90s total-wall-clock ceiling across every attempt/backoff combined — see
  below) for resilience against slow/unresponsive ATS endpoints.
- **JSON-safety** (`src/lib/sources/ats/http.ts`'s `safeFetchJson` / `parseJsonBody`):
  a 200-status WAF/bot-challenge page satisfies `res.ok` but crashes a bare
  `res.json()` call, surfacing as a misleading generic parse error. `parseJsonBody`
  checks status, then `content-type`, then parses, returning one consistent result
  type instead of each fetcher repeating (and drifting on) the same three failure
  modes; `safeFetchJson` wraps `safeFetch` + `parseJsonBody` for the common case,
  and `workable.ts` calls `parseJsonBody` directly on the `Response` its own queued
  fetch already produced. All 15 fetchers route their list-call through `safeFetch`
  (the JSON fetchers via `safeFetchJson`/`parseJsonBody`; WeWorkRemotely and FAU Jobs read
  their RSS text via `safeFetch` and reject oversized bodies before parsing).
  Two fetchers' per-job detail-fetch fan-out (`workable.ts`, `bamboohr.ts`) are left
  on their own inline `res.ok`/`try-catch` handling by design — a bad detail
  response there already degrades gracefully (falls back to the list description)
  rather than crashing, so it isn't the failure mode this pattern targets.
  `teamtailor.ts` additionally guards the parsed body's shape explicitly
  (`Array.isArray` on the expected `data` field): JSON-safety alone doesn't catch a
  200 response whose body is valid JSON but missing the expected field, which is
  what actually crashed on a live board (Yodo1) — see
  `docs/solutions/bugs/issue-52-429-404-followup-part3.md`. The same shape-trust
  gap exists in `greenhouse.ts` and `lever.ts` with no live evidence of it firing
  there; noted in each file rather than speculatively fixed. SmartRecruiters validates
  its list and detail payload shapes explicitly (`Invalid SmartRecruiters list response
shape` prevents detail fetches).
- **Concurrency limiting** (`pLimit`) for fan-out within a single ATS call, separate from
  the cross-company limiter in `runner.ts`.
- **Per-host lane pools** (`src/lib/sources/ats/http.ts`'s `queueByHost`,
  `HOST_LANE_COUNT` = 2; mirrored in `workable.ts`'s `queueWorkable`,
  `WORKABLE_LANE_COUNT` = 2): every ATS that serves all companies from one shared
  host (Greenhouse, Lever, Ashby, SmartRecruiters, Breezy, Teamtailor,
  Workable) routes through `HOST_LANE_COUNT` independent staggered chains per host,
  not one fully-serial queue — a single serial chain scales wall-clock time linearly
  with total request count on that host across every company in the run, which is
  what caused the Workable 504 (see §"Known regressions" below) and was latent here
  too until it was actually exercised hard enough (SmartRecruiters' per-company
  detail-page fanout shares one host across every SmartRecruiters company). Each
  `safeFetch`/`fetchWorkableUrl` call additionally enforces its own 90s total-time
  ceiling independent of retry count, since a lane is a serial chain — one request
  stuck retrying would otherwise hold up everything queued behind it in that lane for
  up to the full theoretical worst case (~270s), regardless of any dispatch-level
  deadline the caller checks before starting new work (see `fetch-jobs.ts` below).
  Workable's queue is additionally paired with a persisted blocklist
  (`isWorkableBlocked` / `markWorkableSlugsBlocked24h`) and budget config, loaded
  from / flushed to `app_config` (`loadWorkableStateFromDB`, `flushWorkable429sToDB`)
  so it survives across stateless serverless invocations, which don't share memory or
  disk between cron runs. Lane counts and the 90s ceiling are informed defaults, not
  measured ones — none of these ATS types publish a rate limit for their
  unauthenticated endpoints, so they're tuned against `cron_logs_v2` duration and
  429 count after live runs, not a documented number. Remotive, RemoteOK,
  Himalayas, Arbeitnow, WeWorkRemotely, and Working Nomads are the exceptions: Remotive's public
  feed documents a stated policy (a couple of requests per day, max 4, > 2/min
  blocked), recorded in the module header; RemoteOK's notice states no numeric
  limit (the twice-daily single fetch is conservative), also recorded in its
  header; Himalayas' free public API needs no key (an optional key lifts limits
  to 60 requests/minute and 10,000/day), and its bounded 5-page walk with 300 ms
  pacing sits well inside that allowance; Arbeitnow's free API terms ask not to
  abuse and to link back (no numeric limit), served by its bounded 3-page walk
  with 300 ms pacing; WeWorkRemotely is a public RSS feed with no numeric limit,
  served by one bounded pull per run honoring its 60-second TTL; Working Nomads
  documents no numeric limit and exposes no written terms page (noted as a caveat
  in its header), served by one bounded request per run; FAU Jobs documents no numeric
  limit, served by one bounded RSS pull per run with stored posting links and
  `source_name` attribution, and its feed-only decision/no-detail-fetch caveat is
  recorded in the module header — all recorded in each module header; the cron's
  twice-daily fetch sits inside the Remotive policy.
- **Logging**: `safeFetch`/`fetchWorkableUrl` (per request: host/slug, attempt,
  status, elapsed ms), `fetch-jobs.ts` (per company+mode: dispatch start, done, or
  skipped-past-deadline), and `runner.ts` (per phase: companies loaded, workable
  state loaded, fetch phase start/end, upsert done) all `console.log`/`warn`/`error`.
  This exists because there was previously zero logging anywhere in the fetch
  pipeline — when Vercel hard-kills a run at the `maxDuration` ceiling, the function
  dies before the `cron_logs_v2` insert ever runs, so without these lines a killed
  run leaves no trace anywhere. Retrieve via `vercel logs <deployment-url>` (Hobby
  plan retains runtime logs for 1 hour) or the Vercel dashboard's Logs tab.
- **`processJobs()`** — the shared normalization step every fetcher funnels through
  (`ats/job-processing.ts`). Normalizes location/workplace/employment/language fields,
  detects work-authorization signals, and stamps the pipeline `mode` (remote → `global`);
  it does **not** filter by age, title, role, or skill — age filtering is the per-user
  date gate in the dashboard SQL (§5.2), and the role gate was removed on purpose when
  the app went multi-tenant (see §3).

`src/lib/ats-bridge.ts` is a thin adapter layer: it converts a `ats_companies` DB row
into the `ATSConfig`shape the fetchers expect, dispatches to the right fetcher based on`row.ats`, and normalizes the result into the `RawJob`shape used by the rest of the
pipeline (including the`date_unknown`heuristic: if a parsed`postedAt`lands within 30
seconds of`fetchedAt`, it's treated as a fallback/unknown date rather than a real one).

---

## 8. Security model

- **Two Supabase clients, deliberately separated**:
  - `createServerClient()` / browser `createClient()` — anon key, RLS-enforced, used for
    identity (`getUser()`) and any client-facing reads that should respect row-level
    security.
  - `createAdminClient()` — service-role key, **bypasses RLS entirely**. Used for cron
    writes, admin routes, and any cross-user read/write (e.g. dashboard route reading
    another table's shared `raw_jobs`). Explicitly documented as server-only / never to
    be exposed to the browser.
- **`role` is write-protected** at the application layer: `/api/settings` PATCH strips
  any client-supplied `role` field before processing, and `/auth/callback` never sets
  `role` on profile upsert — it can only be changed via direct database access with the
  service-role key, not through any API surface.
- **`CRON_SECRET`** gates `/api/cron`, checked via either `Authorization: Bearer` (CI) or
  a `secret` query param (Vercel Cron GET). There's no in-app UI that triggers a scrape —
  the admin page (`/admin`) only _displays_ `cron_logs_v2` history; the scrape is only
  ever invoked by GitHub Actions or a manual `curl`/`pnpm run cron`. The secret never
  appears in any client-rendered code, since nothing in the UI references it.
- **Blocked users**: `user_profiles.is_active = false` is checked in the proxy on every
  request to a protected path; a blocked user is actively signed out and redirected, not
  just hidden from UI.
- **Per-user secrets stay per-user**: each user's Gemini key lives in `user_profiles` and
  is only ever read server-side to make Gemini calls on that user's behalf — it's never
  returned to the client (`/api/settings` GET only returns `has_gemini_key: boolean`).

---

## 9. Email & scheduling

| Workflow                                 | Trigger                 | Calls                                                               | Auth needed                                                                    |
| ---------------------------------------- | ----------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `.github/workflows/cron.yml`             | 07:00 + 16:00 UTC daily | `POST /api/cron`                                                    | `CRON_SECRET`, `VERCEL_PRODUCTION_URL`                                         |
| `.github/workflows/salary-reminders.yml` | 1st of month, 09:00 UTC | Runs `scripts/send-salary-reminders.ts` directly (not an API route) | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SMTP_*`, `VERCEL_PRODUCTION_URL` |

Both can also be run locally/manually: `pnpm run cron`, `pnpm run salary-reminders`.

Two email types, both sent via Nodemailer/SMTP (`src/lib/email.ts`):

- **Job alert (pre-Gemini candidates)** — sent after each cron run to eligible
  users (opted in to email alerts; defaults to enabled). Lists the user's candidate set as the
  dashboard computes it _before_ the AI filter: the same
  `jr_get_filtered_raw_jobs_for_profile` RPC and the same non-Gemini gates
  (`selectPreGeminiCandidates`), scored with `scoreJob`, confirmed-only
  (location-uncertain postings stay in the dashboard's "Location needs review"
  split), top-10 with "+K more in your feed", explicitly labeled "before your
  AI filter" so email and feed can never disagree. A job is announced at most
  once per user via `user_emailed_job_candidates` (canonical posting identity,
  shared with `mergeJobs`); the review-cache annotation reads persisted
  `user_job_gemini_reviews` decisions at zero Gemini cost. Settings resolve
  through `resolveUserSettingsForBackground` (admin client) because the
  request-scoped resolver returns nothing in cron. The email phase carries a
  deadline so late users are skipped instead of overrunning `maxDuration`; a
  user with an empty confirmed set receives nothing at all (#153) — the alert
  only ever carries new confirmed candidate jobs.
- **Monthly salary reminder** — sent to users whose most recent `salary_reports`
  entry is stale, via the standalone monthly script/workflow above.

---

## 10. Directory structure

```
src/
├── proxy.ts                      # Route-level auth/onboarding/admin gate
├── app/
│   ├── page.tsx                  # Public landing page
│   ├── login/                    # OAuth login
│   ├── submit/                    # Public "suggest a company" form
│   ├── companies/                  # Public featured-companies browse
│   ├── job/[id]/                  # Job detail page
│   ├── auth/callback/             # Supabase OAuth callback handler
│   ├── (protected)/                # Auth-required route group (URL-transparent)
│   │   ├── layout.tsx              # Server-side auth re-check + AppShell
│   │   ├── onboarding/             # First-run settings setup (guarded by OnboardingGuard)
│   │   ├── dashboard/              # Main personalized job feed
│   │   ├── pipeline/               # Pipeline funnel visualization
│   │   ├── settings/               # Per-user settings form
│   │   ├── salary/                 # Salary explorer + submission
│   │   ├── tracker/                # Application kanban tracker
│   │   └── admin/                  # role='admin'-only pages
│   └── api/
│       ├── account/                # Self-service account deletion
│       ├── cron/                   # Scrape trigger (CRON_SECRET-gated)
│       ├── dashboard/               # Lazy-C per-user rebuild
│       ├── settings/                 # Get/patch resolved + raw settings
│       ├── jobs/[id]/                 # Single job lookup from user's own cache
│       ├── strategy/                  # On-demand Gemini application strategy
│       ├── submit/                     # Public company submission intake
│       ├── salary/                      # Salary aggregate + submission
│       ├── tracker/, tracker/[id]/       # Tracker entry CRUD
│       ├── admin/                         # companies, defaults, submissions, users, test-ats, student-attribution, source-yield + arbeitnow-evaluation (read-only reports)
│       └── test/e2e-login/                # Secret-gated Playwright login (dev/CI only)
├── components/                    # admin/, dashboard/, layout/, onboarding/,
│                                   # pipeline/, salary/, settings/, tracker/
├── lib/
│   ├── runner.ts                  # Cron orchestrator (companies → raw_jobs via lineage RPC, hydration flush, attempt telemetry, shadow observation)
│   ├── cron/
│   │   ├── raw-job-lineage.ts     # Versioned content hash + work-auth resolution (v1:<sha256>)
│   │   ├── upsert-raw-jobs.ts     # Chunked jr_upsert_raw_jobs RPC writer, outcomes, kill switch
│   │   ├── source-fetch-attempt-types.ts    # Attempt states/records + SOURCE_FETCH_TELEMETRY_ENABLED flag
│   │   ├── source-fetch-attempts.ts         # Attempt drafts/settlement/error classification/DB flush
│   │   ├── source-fetch-attempts-persistence.ts  # C1 outcome reconciliation, facets, unpersisted ids
│   │   └── source-fetch-attempts-run.ts     # Runner hook: finalize, flush, telemetry overhead summary
│   ├── ats-bridge.ts              # DB row → ATS fetcher adapter (exposes rawCount)
│   ├── canonical-posting-id.ts    # Shared canonical raw_jobs.id helper (bridge + known-jobs caches)
│   ├── quick-text-match.ts        # Shared quick-text matching helpers (dashboard + attribution)
│   ├── city-normalization.ts      # Reviewed city aliases/canonical identity/country resolution
│   ├── location-repair.ts         # Idempotent raw_jobs location repair planner
│   ├── employment-vocabulary.ts   # Table-driven working-student/assistant/employment vocabulary + role headings
│   ├── employment-evidence.ts     # Provider/title-or-heading/body evidence classifier + stored-tag reconciliation
│   ├── student-attribution*.ts    # Gate attribution API, cohort summary, reproducible report
│   ├── source-fetch-telemetry-report*.ts  # Frozen 7/28-day source yield/streak/latency report builder
│   ├── source-baseline-*.ts       # Frozen C3 baseline report builder/loader/CLI/rotation/cohort modules
│   ├── source-schedule-*.ts       # Shadow scheduler policy/selection/transitions/observation/store/report modules
│   ├── arbeitnow-evaluation-*.ts  # Frozen Arbeitnow evaluation report builder/loader/gates/duplicates/audit
│   ├── sources/ats-utils.ts       # Stable facade over sources/ats/ (15 fetchers + shared utilities)
│   ├── settings.ts                # Default ⊕ user settings resolution (+ resolveReportSettings)
│   ├── scoring.ts                 # Date/settings gates + scoring + merge/dedupe (title-only seniority)
│   ├── gemini.ts                  # Per-user Gemini filtering + strategy (fallback/batch/review-cache in sibling files)
│   ├── email.ts                   # Job alert + salary reminder emails
│   ├── constants.ts               # Shared skill registry / seniority / geo constants
│   ├── database.types.ts          # Generated Supabase schema types
│   ├── types.ts                   # Domain types (RawJob, ScoredJob, ResolvedSettings, …)
│   └── supabase/
│       ├── admin.ts                # Service-role client (RLS bypass, server-only)
│       ├── server.ts               # Cookie-bound SSR client + getUser()/getUserProfile()
│       └── client.ts                # Browser client (anon key + RLS)
├── types/                          # Shared types: job.ts (domain unions incl. JobMode), api.ts (route contracts incl. IdRouteContext), index.ts
└── scripts/cron.ts                 # Local entrypoint for `pnpm run cron`
scripts/send-salary-reminders.ts    # Local/CI entrypoint for the monthly reminder job
scripts/backfill-employment-evidence.ts  # Idempotent working-student evidence backfill (dry-run default, --apply writes)
scripts/backfill-city-normalization.ts   # Idempotent canonical-city/structured location repair (dry-run default, --apply writes)
scripts/arbeitnow-evaluation-report.ts   # Read-only frozen Arbeitnow evaluation report CLI (UTC window/labels)
src/scripts/source-baseline-report.ts    # Read-only frozen C3 baseline report CLI (UTC window/dry-run/output)
src/scripts/source-schedule-shadow-report.ts  # Read-only shadow scheduler evidence report CLI (UTC window/dry-run/output)
```

`src/lib/sources/ats/` additionally contains `request-telemetry.ts` (AsyncLocalStorage
request collector), `known-jobs.ts` (Workable/SmartRecruiters known descriptions and
hydration timestamp flush), `smart-recruiters-detail.ts` (detail parsing + guarded list
walk), and `smart-recruiters-hydration.ts` (freshness/reuse/budget planning).

---

## 11. Testing

Unit specs: Vitest in `src/lib/__tests__/` and route tests (~132 test files total, run
with `pnpm test`), covering scoring/gating logic, employment evidence, city identity/
structured Greenhouse parsing/location repair, settings resolution, the ATS bridge
adapter, the cron orchestrator + run lock + dispatch cursor, source fetch attempt
telemetry and yield report, C3 schedule-state selector-never-reads and frozen baseline
reports/rotation/evidence gates, shadow scheduler policy/selection/transitions/
observation/store/report/CLI/runner/migration cases, SmartRecruiters parsing/reuse/
pagination, Gemini filtering and the review cache, Arbeitnow evaluation report/gates/
route, email notifications, domain-counts persistence, account deletion, and route
handlers invoked directly via `Request` objects.

E2E: a Playwright suite in `e2e/` (`playwright.config.ts` boots `pnpm dev` locally and
`pnpm start` in CI; a secret-gated `/api/test/e2e-login` route stands in for Google
OAuth, which can't run headless).

Gates: `.github/workflows/e2e.yml` runs `pnpm lint` → `pnpm test` → `pnpm build` → the
Playwright suite. Locally, husky enforces lint-staged on commit and `vitest` + the
`database.types.ts` drift check (see §13) on push. Layer-boundary imports are enforced
by `eslint.config.mjs` rules, and server-only modules declare `import "server-only"`.

---

## 12. Migration model

The system was rebuilt from a single-user tool into a multi-tenant platform. The original single-user ingestion fetchers (`sources/ats-utils.ts`) were extended with new features (per-user seniority config, atomic domain counts, Teamtailor/Breezy tracking, Supabase-backed rate limiting) rather than replaced. The multi-tenant layer was built as new files (`runner.ts`, `ats-bridge.ts`, `/api/cron`, `/api/dashboard`, `proxy.ts`) that import and adapt the fetchers. `ats-bridge.ts` reshapes data between the fetcher signatures and the new DB-backed types.

Applying schema changes: `supabase db push` is the canonical path (the project is
linked; `SUPABASE_ACCESS_TOKEN` stays in `.env.local`). The CLI compares
`supabase/migrations/` against the live `supabase_migrations.schema_migrations`
registry and applies exactly the delta — the registry is kept in sync with the
folder, so hand-applying migrations in the SQL editor is off the table. The only
exception: destructive one-off runs live in `supabase/manual-migrations/`
(excluded from `db push` by design; they require a reviewed backup and explicit
operator execution). Additive data fixes that must reuse application logic (e.g.
the location normalizer or employment-evidence classifier) ship as `scripts/*.ts`
one-shots run from the repo (`pnpm run backfill-country-codes`,
`pnpm run backfill-employment-evidence`, `pnpm run backfill-city-normalization`),
never as duplicated SQL lists; the city repair reuses the application normalizer and
preserves canonical posting IDs, with no SQL alias list.

Recent additive migrations in this wave: `20261230135000_add_smartrecruiters_description_hydrated_at.sql`
(nullable `raw_jobs.description_hydrated_at`), `20261230140000_source_fetch_attempts.sql`
(`source_fetch_attempts` + `cron_logs_v2.run_id`),
`20261230145000_source_fetch_attempts_hardening.sql` (`new_job_ids` parity constraint),
`20261230150000_source_schedule_state.sql` (standalone `source_schedule_state` keyed
`(company_id, mode)` with RLS/no policies and service-role grants),
`20261230155000_source_schedule_state_hardening.sql` (`updated_at` touch trigger +
explicit service-role delete grant), and
`20261230160000_source_schedule_shadow_observations.sql` (standalone
`source_schedule_shadow_observations` keyed `run_id`, RLS/no policies,
service-role-only select/insert/update/delete). The telemetry/hydration migration
headers record rollback: `source_fetch_attempts` is a standalone table that can be
dropped without affecting scraping or cursor state, and `cron_logs_v2.run_id` may
remain or be dropped; SmartRecruiters rollback flags disable reuse/paging behavior
without reverting schema or parsing safeguards. Both `source_schedule_state` and
`source_schedule_shadow_observations` are standalone: rollback is
`drop table if exists public.source_schedule_state` (hardening trigger/function may be
dropped and delete grant revoked separately) and
`drop table if exists public.source_schedule_shadow_observations`; shadow collection is
disabled independently by `SOURCE_SCHEDULE_SHADOW_ENABLED=false/0/off/no`. C3
selection/ingestion never reads or writes `source_schedule_state`; shadow observation
loads it read-only and never writes it, and no production scheduler reads the state or
shadow observation tables.

---

## 13. Environment variables

```env
SUPABASE_URL=                     # service-role access (server only)
SUPABASE_SERVICE_ROLE_KEY=        # server only — never expose to the browser
NEXT_PUBLIC_SUPABASE_URL=         # anon/browser client
NEXT_PUBLIC_SUPABASE_ANON_KEY=    # anon/browser client
CRON_SECRET=                      # shared secret for /api/cron
SMTP_HOST=
SMTP_PORT=
SMTP_USER=
SMTP_PASS=
NEXT_PUBLIC_APP_URL=
REMIND_AFTER_DAYS=                # salary-reminder staleness threshold (default 28)
E2E_TEST_SECRET=                  # gates /api/test/e2e-login (test environments only)
TEST_USER_EMAIL=                  # the account e2e-login signs in as
SUPABASE_ACCESS_TOKEN=            # local only — pnpm gen:types / pre-push drift check / supabase db push
RAW_JOB_LINEAGE_ENABLED=          # optional; default on — 0/false/off/no disables the lineage RPC (plain raw_jobs upsert)
SOURCE_FETCH_TELEMETRY_ENABLED=   # optional; default on — 0/false/off/no disables source_fetch_attempts collection
SMARTRECRUITERS_REUSE_DISABLED=   # optional; default off — 1/true/on/yes disables fresh-description reuse skipping
SMARTRECRUITERS_PAGING_DISABLED=  # optional; default off — 1/true/on/yes returns to first-page enumeration
SOURCE_SCHEDULE_SHADOW_ENABLED=   # optional; default on — 0/false/off/no disables shadow observation recording and DB access
ARBEITNOW_REPORT_ENV_FILE=        # optional CLI-only dotenv path for scripts/arbeitnow-evaluation-report.ts (default .env.local)
```

GitHub Actions additionally requires `VERCEL_PRODUCTION_URL` as a repo secret (target
host for the cron POST), alongside the same Supabase/SMTP secrets above.

`SUPABASE_ACCESS_TOKEN` deliberately lives only in local `.env.local`: `pnpm gen:types`
regenerates `src/lib/database.types.ts` from the live schema, the pre-push hook runs
`pnpm check:db-types` (a write-free comparison) so a schema change made outside this repo
can't leave the committed types behind, and `supabase db push` (the canonical migration
apply path, §12) authenticates with it. It is never stored in CI — personal access tokens
expire, and both commands say exactly that, with the dashboard URL to mint a new one,
when the token stops working.
