# 🎯 Job Radar

A multi-tenant job-hunting dashboard. Anyone can sign in, configure their own
skill list, seniority preferences, and filtering rules, and get a personalized
feed of roles scraped across hundreds of ATS-listed companies — scored
against _their_ settings, not a hardcoded profile.

The scraper pulls every job a company posts, of any discipline, into the shared
pool. Every filtering decision (skills, seniority, excluded/required
keywords, blacklisted locations, Gemini's filter prompt) lives in
`/settings`, per user.

> 📐 For the full system breakdown — data model, request flows (auth, cron
> ingestion, per-user dashboard rebuild), the ATS ingestion layer, and the
> security model — see **[ARCHITECTURE.md](./docs/ARCHITECTURE.md)**.

---

## ✨ Features

| Page         | What it's for                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `/dashboard` | Personalized, scored job feed across all enabled pipelines                                     |
| `/job/[id]`  | Full posting detail: language/work-authorization clues with evidence, score breakdown          |
| `/pipeline`  | Funnel view of how many jobs survive each filtering stage                                      |
| `/tracker`   | Status-tracked application list (saved → applied → interviewing → offer/rejected/ghosted)      |
| `/salary`    | Community-sourced salary explorer; submit your own anonymized data point                       |
| `/settings`  | Per-user skills, seniority, keyword rules, pipelines, source-country visibility, Gemini prompt |
| `/companies` | Public read-only directory of featured companies                                               |
| `/submit`    | Public form to suggest a new company to scrape                                                 |
| `/admin`     | Admin-only: users, companies, global defaults, pending submissions, controlled cron rerun      |

---

## 🛤️ Pipelines

Two ingestion pipelines, each independently toggleable per user in `/settings`:

| Pipeline   | What it is                                 |
| ---------- | ------------------------------------------ |
| **Local**  | Ingestion tag for local-market sources     |
| **Global** | Ingestion tag for worldwide remote sources |

The tags are company-level catalog flags, not per-user definitions: what
counts as _your_ local is user-dependent. Your search profile's target
locations, your source-country visibility, and the dashboard's per-user tab
grouping decide which matches you see and where they land — two users with
different profiles see different "local" results from the same pool.

Companies are sourced through fifteen ingest paths — Greenhouse, Lever, Ashby,
Workable, Teamtailor, Breezy, SmartRecruiters, BambooHR, and the Remotive,
RemoteOK, Himalayas, Arbeitnow, WeWorkRemotely, and Working Nomads job boards
(board-level connectors: one catalog row each, many hiring companies), plus
FAU Jobs (Friedrich-Alexander-Universität's jobs RSS feed, a single-employer
feed-only ingest: title, link, and posting date only, with no description or
location and no HTML detail fetch). SmartRecruiters walks its postings in guarded
offset pages and hydrates descriptions with 7-day freshness reuse and bounded
detail budgets. New companies can be submitted publicly at
`/submit` and approved by an admin at `/admin/submissions`.

The interface is available in English and German (language toggle in the
navigation; unsupported locales fall back to English). Job postings always keep
their original language.

Per-user **source-country visibility** in `/settings` hides or shows employers
by the country of their source; postings whose source country is unknown are
never hidden by that filter.

---

## 🚀 How filtering actually works

Cheapest filters first, so Gemini only ever sees jobs that already cleared the
free ones:

1. **Database RPC** (`jr_get_filtered_raw_jobs_for_profile`) — the user's date
   window, workplace/employment types, source-country exclusions, and location
   preferences are applied in SQL, before the 2,000-row candidate cap, and
   returned with a per-stage funnel.
2. **Text + settings gates** — a quick skill/required-term pass, then the
   regex gates: seniority, excluded/required keywords, blacklisted locations,
   skill match, and the global-mode region rules — all against the user's own
   `/settings`, never a hardcoded list.
3. **Gemini gate** — the user's own Gemini API key evaluates what survived
   stage 2 against their own custom filter prompt, returning a pass/fail plus
   a short reason per job. Decisions persist per prompt hash
   (`user_job_gemini_reviews`), so unchanged jobs are never re-reviewed; a
   Gemini failure fails open rather than silently losing a job.

Scoring after that: skill match, recency (always computed live, never frozen
at insert time), and relocation bonus — weights configurable per user.
**Bonus skills** ("nice to have," e.g. Docker/AWS) are shown but never scored.

**Location honesty:** when your search profile pins locations, postings whose
country cannot be resolved stay visible in a collapsed "Location needs review"
section and are excluded from confirmed match counts until normalization gives
them a country. Reviewed city aliases canonicalize at ingestion and when saving
search profiles (e.g. `Nuremberg`/`Nürnberg` → `Nürnberg`), and Greenhouse
six-field structured locations are parsed safely so postal/region noise does not
become a city; `pnpm run backfill-city-normalization` repairs existing stored
city/country identity rows idempotently (dry run by default; pass `--apply` to
write).

Per-user results are cached (`user_jobs_cache`) and only recomputed when the
shared raw job pool is newer than the cache — most dashboard loads are
instant; the first rebuild after a cron run executes the full pipeline: the RPC
stage under its own 30 s statement budget, the rebuild overall under the
route's 50 s request deadline.

---

## ⏰ Scheduling

Two **scheduled** GitHub Actions workflows:

- `.github/workflows/cron.yml` — the scrape, twice daily (07:00 + 16:00 UTC),
  calling `POST /api/cron`.
- `.github/workflows/salary-reminders.yml` — monthly (1st @ 09:00 UTC), runs
  `scripts/send-salary-reminders.ts` directly (not an API route).

A manual rerun from `/admin` is lock-protected (`cron_run_lock`) so it can
never overlap the scheduled scrape. Across the two workflows these repo secrets
are required: `CRON_SECRET`, `VERCEL_PRODUCTION_URL`, `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`
(the exact per-workflow split is in ARCHITECTURE §9; `cron.yml` needs only
`CRON_SECRET` + `VERCEL_PRODUCTION_URL`).

For local/manual runs: `pnpm run cron` and `pnpm run salary-reminders`.

---

## 📧 Email alerts

Per-user opt-out (`/settings` → Email Alerts, default on):

- **Job alert** — sent after each cron run **only when there is something to
  show**: the user's pre-Gemini candidate set (the dashboard's exact pipeline
  minus the AI-filter stage), scored, capped at top 10, explicitly labeled
  "before your AI filter". Each job is emailed **at most once per user, ever**
  (dedupe via `user_emailed_job_candidates`). When there is nothing new, the
  user receives **nothing** — no placeholder note.
- **Monthly salary reminder** — nudges users whose salary report is stale.

---

## 🛠️ Architecture & Setup

- **Frontend**: Next.js 16 (App Router), inline-style dark theme.
- **Auth**: Supabase Auth (Google OAuth), enforced for all protected routes
  via `proxy.ts`. Role (`user`/`admin`) is only ever set via direct
  database access — no API surface can grant it.
- **Backend**: Supabase Postgres. Key tables: `user_profiles`, `ats_companies`,
  `raw_jobs`, `user_jobs_cache`, `user_settings`, `default_settings`,
  `app_config`, `cron_logs_v2`, `ats_submissions`, `salary_reports`,
  `tracker_entries`, `user_job_gemini_reviews`, `user_emailed_job_candidates`,
  `cron_run_lock`, `source_fetch_attempts`, `source_schedule_state` (reserved
  future scheduler state; current selection never reads it),
  `source_schedule_shadow_observations` (observational per-run shadow-scheduler
  snapshots; production selection never reads it, recording disabled by
  `SOURCE_SCHEDULE_SHADOW_ENABLED=0`/`false`/`off`/`no`). Schema changes apply via
  `supabase db push` against the
  synced migration registry (destructive one-off runs aside — see
  `supabase/manual-migrations/`).
- **AI**: Each user supplies their own Gemini API key (`user_profiles.gemini_api_key`).
- **Email**: Nodemailer via SMTP.

### Environment Variables (`.env.local`)

```env
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
CRON_SECRET=...
SMTP_HOST=...
SMTP_PORT=...
SMTP_USER=...
SMTP_PASS=...
NEXT_PUBLIC_APP_URL=...
```

Non-exhaustive — see ARCHITECTURE §13 for the full variable contract.

### Scripts

- `pnpm run dev` / `build` / `start` / `lint` / `test`
- `pnpm run cron` — run the scrape once, locally.
- `pnpm exec ts-node -r tsconfig-paths/register --project tsconfig.scripts.json scripts/curate-student-sources.ts`
  — dry-run focused student-source curation. Add `--apply` to soft-pause unrelated
  active companies with a recovery backup. Use `--restore <backup-file>` to restore
  them; a safety cap keeps at most 40 active sources.
- `pnpm run salary-reminders` — run the monthly salary reminder check once, locally.
- `pnpm gen:types` / `pnpm check:db-types` — regenerate or verify the committed
  Supabase types (the latter gates `git push`).
- `pnpm run backfill-country-codes` — idempotent location-normalization backfill.
- `pnpm run backfill-city-normalization` — idempotent canonical-city/structured
  Greenhouse location repair (dry run by default, with country/city transition
  reports; pass `--apply` to update stored city/country identity fields).
- `pnpm run backfill-employment-evidence` — idempotent employment-evidence
  reconciliation for stored `working_student` tags (dry run by default; pass
  `--apply` to update `employment_types`).
- `src/scripts/source-baseline-report.ts --window-start <UTC ISO> --window-end <UTC ISO> [--output <path>] [--dry-run]`
  — read-only C3 frozen baseline report CLI (run with the repo's `ts-node`
  scripts config; no package script).
- `src/scripts/source-schedule-shadow-report.ts --window-start <UTC ISO> --window-end <UTC ISO> [--output <path>] [--dry-run]`
  — read-only #187 shadow-scheduler evidence report CLI (actual-vs-hypothetical
  comparison, rotation coverage, ≥7-day/≥1-rotation gate; always on hold,
  production activation belongs to #189).

### Admin

`/admin` (role-gated via `user_profiles.role = 'admin'`): overview stats,
user management, company management, global defaults, pending submissions,
Workable rate-limit status, and a lock-protected manual cron rerun.

Admin-only read-only diagnostic routes: `GET /api/admin/student-attribution`
returns the student-matching gate attribution report over a frozen Germany-pilot
profile (`germany_pilot_defaults`), including working-student evidence categories;
`GET /api/admin/source-yield` returns the frozen rolling 7/28-day source fetch
yield report from `source_fetch_attempts` (paginating all attempts in the window);
`GET /api/admin/arbeitnow-evaluation` returns the frozen Arbeitnow evaluation
report (explicit UTC `windowStart`/`windowEnd` or trailing 28 days; the read-only
CLI `scripts/arbeitnow-evaluation-report.ts` shares the same report builder and
also accepts `--labels`). All make no connector, Gemini, cron, email,
scheduler, ranking, or database write changes. The Arbeitnow 2–4-week evaluation
cohort has not elapsed, so the pilot's continue/stop gate remains open (#186).

---

## 📜 Principles

- **Per-user source of truth**: filtering decisions live in `/settings`,
  never hardcoded in the ingestion pipeline.
- **Cheap filters before expensive ones**: SQL gates → regex gates → Gemini,
  in that order, to keep Gemini token usage proportional to what's actually
  worth checking.
- **Transparency**: every Gemini decision returns a reason alongside its
  pass/fail; whether that reason includes a verbatim quote depends on how the
  filter prompt is written, since the prompt itself is per-user/admin
  configurable rather than fixed in code.
- **Honest labels**: unresolvable locations render as "Location not specified"
  rather than pretending to be a place; the alert email carries only confirmed
  candidates and stays silent when there is nothing new.

---

See **[ARCHITECTURE.md](./docs/ARCHITECTURE.md)** for request-flow diagrams, the
full data model, and the security model behind all of the above.
