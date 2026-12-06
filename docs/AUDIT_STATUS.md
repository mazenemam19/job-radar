# Salary Page — Data Model Redesign (open initiative)

Purpose: resume this work in a new chat without re-deriving findings. Point
Claude at this file + the repo and say "read docs/AUDIT_STATUS.md and
continue."

## Motivation (why this page exists at all)

Job Radar's core loop is reducing time-to-employed. Salary blindness is a
direct lever on that: a candidate who doesn't know market rate either
lowballs themselves into a bad offer or holds out too long negotiating
against a number they invented. Decision: **keep the page**, it belongs in
the system. Do not build it out further than the fixes below until
submission volume justifies more — the privacy floor (2+ reports per bucket)
means most buckets stay empty until there's real usage.

Public (non-authenticated) access to this page is a separate future decision,
explicitly deferred — not in scope for this initiative. Note for whoever
picks that up later: going public makes the privacy-floor argument _stronger_,
not weaker — do not lower it to compensate for a public audience.

## Findings from the design discussion (all verified against actual code,

not assumed)

1. **Currency/location mixing — was assumed to be a problem, verified NOT
   to be one.** `aggregateSalaries()` in `src/app/api/salary/route.ts`
   already keys buckets on `currency` AND `pipeline` (local/global). A local
   EGP senior and a remote-global USD senior already cannot land in the same
   bucket. No fix needed here.
2. **`SalaryCurrency` type is missing SAR** (`src/lib/types.ts`) despite
   SAR being a common payout currency for Egypt-based remote workers. Real
   gap.
3. **`role_title` is free text used as the exact-match grouping key**
   (`src/app/api/salary/route.ts`, `aggregateSalaries`). "Senior Frontend
   Engineer" and "Sr. Frontend Engineer" never merge into the same bucket,
   which — combined with the privacy floor — means most buckets may never
   clear 2 reports. Fix does NOT require a schema change: `role_title` is
   already a plain text column, this is a frontend change (swap the free-text
   `<input>` in `SalaryPage.tsx`'s `Field` component for a `<select>` off a
   fixed role list). The fixed role list itself still needs to be defined —
   not done yet.
4. **`GET /api/salary` ignores `reported_at` entirely** — pulls the most
   recent 1000 rows total with no date filter, so a low-volume bucket can
   silently include a stale report from years ago sitting next to a fresh
   one, especially misleading given EGP's inflation. Fix: add a date filter
   (e.g. last 12 months) to the query in `src/app/api/salary/route.ts` and
   surface the date range on the chart.
5. **Currency conversion was considered and rejected.** Converting EGP to
   USD (or any cross-currency normalization) was the original instinct but
   is wrong given continuous EGP devaluation — a historical EGP amount
   converted at today's rate fabricates a number that never existed; converted
   at report-time rate it's stale the moment the rate moves again. Decision:
   **do not convert currency.** Keep buckets currency-segmented as they
   already are, just label sections clearly.
6. **Schema smell: `salary_egp` + `salary_usd` + `currency` is redundant.**
   `currency` already discriminates which currency a row is in; having
   separate amount columns per currency means every new currency (SAR, and
   whatever comes after) requires a new migration forever. Fix: collapse to
   a single `amount` column, keep `currency` as the sole discriminator.
7. **EUR/GBP client bug, folded into the schema fix rather than patched
   separately**: `SalaryPage.tsx`'s `handleSubmit` only ever sets
   `salary_usd` when `currency === "USD"`, so EUR/GBP submissions silently
   lose the amount today (both `salary_egp` and `salary_usd` end up null).
   Fixed as a side effect of migrating to a single `amount` column instead
   of being patched in the old two-column shape.
8. **`sendSalaryReminderEmail()` in `src/lib/email.ts` is fully built
   (template + send function) but is called by nothing** — not
   `cron/route.ts`, not `runner.ts`, anywhere. The `salary_reminder_enabled`
   setting is persisted end-to-end in Settings but nothing ever reads it to
   decide whether to send. `reminder_sent_at` on `salary_reports` is written
   nowhere. **Decision: wire this up for real** (not leave dormant, not
   delete) — implementation not started yet.
9. **Privacy floor (`count < 2` suppression in `aggregateSalaries`) stays
   exactly as-is.** Considered and rejected lowering it — with n=1 you're
   not showing a market rate, you're showing one identifiable person's exact
   salary. Not changing this.

## SQL status

**Phase 1 (safe, additive) — RUN against production.** The `amount` column
exists in the live schema (confirmed against the regenerated
`src/lib/database.types.ts`). The app's read/write paths still use
`salary_egp`/`salary_usd` until step 5 below lands.

**Phase 2 (destructive — drop `salary_egp`/`salary_usd`, extend the
`currency` constraint to include SAR) — blocked on schema info.** Before
writing this, need the output of:

```sql
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_name = 'salary_reports';

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'salary_reports'::regclass;

SELECT policyname, cmd, qual, with_check
FROM pg_policies
WHERE tablename = 'salary_reports';
```

Reason: `currency` may be a Postgres `ENUM` type, a `CHECK` constraint, or
unconstrained — the ALTER statement differs for each, and there may be an
RLS policy referencing `salary_egp`/`salary_usd` by name that would break
silently if dropped blind.

## Remaining implementation steps, in checkpoint order

Each is its own checkpoint — build and confirm one before starting the next.

1. Paste the Phase 2 schema info above back (user) → unblocks Phase 2 SQL
2. Design + implement the reminder cron wiring: monthly cadence (matches
   existing email copy), gated on `salary_reminder_enabled`, tracks
   `reminder_sent_at` to avoid duplicate sends, hooked into existing
   `cron/route.ts` without disturbing the job-scraping pipeline. Needs tests.
3. Add the recency filter to `GET /api/salary`.
4. Define the fixed role list, replace the free-text `role_title` input with
   a `<select>` in `SalaryPage.tsx`.
5. Migrate `POST`/`GET` routes and `aggregateSalaries` from
   `salary_egp`/`salary_usd` to the unified `amount` column; add SAR
   end-to-end (type, form dropdown, API validation).
6. Run Phase 2 SQL (drop old columns) once `amount` is confirmed working.
7. Split `SalaryPage.tsx` into a hook (`hooks/useSalaryReports.ts`), pure
   logic (`lib/salary-form.ts`), and subcomponents, matching the pattern
   already used for `SettingsForm`/`DefaultsForm`/`DashboardClient`. Add
   tests at the lib layer per the existing `vitest.config.ts` `include`
   scope.
8. Update `CHANGELOG.md` once any of the above ships.
