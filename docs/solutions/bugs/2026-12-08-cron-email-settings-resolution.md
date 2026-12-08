---
date: 2026-12-08
category: bugs
tags: [cron, email, settings, supabase, rls, server-only, background-jobs]
files:
  [src/lib/settings.ts, src/lib/cron/send-scan-notifications.ts, src/lib/cron/email-candidates.ts]
---

# The cron email phase silently computed candidates from default settings

## Symptoms

No user-visible symptom at the time of writing — this was caught while implementing
the job-alert email (#138), before it shipped. The email phase called
`resolveUserSettings(userId)` for each eligible user, exactly like the dashboard
route. If it had shipped, every user would have received an email listing jobs
matched against the **global default profile** (React/Next.js skills, no location
targets) instead of their own saved profile — wrong candidates, wrong scores, and
for location-targeting users the wrong location split.

## Root cause

`resolveUserSettings` resolves the user's `user_settings` row through
`createServerClient()` — a Supabase client bound to the HTTP request's cookies.
Two properties of that path make it wrong outside a request:

1. **No session in cron.** The cron route handler runs with `CRON_SECRET`, not a
   user session; the user-scoped client is anonymous. An anonymous `SELECT` on
   `user_settings` is denied by RLS (verified in production: the anon client
   reads **0 rows** with no error), so `getUserSettingsRow`'s `error → null`
   branch fires and the merge silently falls back to defaults.
2. **No request scope at all in scripts.** Outside Next's request store the same
   client throws (`cookies() was called outside a request scope`), which is how
   the first verification probe failed before the fix.

The silent-failure shape is the dangerous part: `getUserSettingsRow` treats every
error as "no row", so a denied read is indistinguishable from a user who never
saved settings.

## Fix

`resolveUserSettingsForBackground(userId, defaults?)` in `settings.ts`: same
`mergeWithDefaults` semantics as the dashboard path, but the `user_settings` row
is read with the admin client (`createAdminClient`), which bypasses RLS and needs
no request scope. The optional `defaults` argument lets a multi-user run read the
shared `default_settings` row once instead of per user. The cron email phase uses
it; the dashboard keeps the request-scoped resolver (correct there — RLS enforces
that a user can only read their own row).

## Lessons

- A settings resolver is only as multi-tenant as its client. Request-scoped
  clients carry an implicit "who is asking" that background jobs don't have;
  background paths need an explicit admin-scoped variant, and the two should share
  the merge logic so they cannot drift.
- `error → null` fallbacks hide authorization failures. When a read's failure mode
  is "user has no row", a denied read looks identical to empty settings — probe
  the denied path (anon client, 0 rows) before trusting the fallback.
- Verification probes for background code must run outside the dev server: the
  `cookies()` throw is the canary that a module is request-bound.
