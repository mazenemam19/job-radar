# AGENTS.md — Job Radar

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Engineering & Codebase Rules

You are operating in a codebase designed for high-velocity, high-trust changes. Treat the repository itself as shared memory: every pattern you leave behind becomes an example future changes will copy.

### 1. Architecture & APIs (Fix Root Causes, Not Symptoms)

- **Use constrained primitives:** Prefer existing framework/wrapper APIs over raw, high-judgment primitives. Do not introduce nuanced or error-prone constructs in product code when a safer abstraction exists.
- **Respect directory and runtime boundaries:** Treat directory and file naming as strict architectural boundaries (e.g., process boundaries, shared types, hot paths). Never cross module boundaries—not even for types—unless explicitly routed through shared modules.
- **Never ship workarounds:** Do not use timers (`setTimeout`, `requestAnimationFrame`, `requestIdleCallback`), retries, or ad-hoc delays to paper over timing, state, or architectural mismatches. Fix the underlying cause.
- **Leave the codebase cleaner:** Remove dead code, deprecated patterns, and superseded workarounds when touching an area so they cannot be copied again.

### 2. Deterministic Checks Over Prose

- **Static checks are mandatory gates:** Type checks, linters, dependency boundary rules, and test suites must pass before a change is considered complete.
- **Follow lint diagnostics:** Treat custom lint errors as architectural guidance—use the recommended pattern rather than suppressing or bypassing the rule.
- **Flag recurring failure modes:** If a mistake cannot be caught automatically yet, propose a lint rule, type constraint, or structural refactor that prevents it permanently.

### 3. Comments & Documentation Discipline

- **Do not write code comments** unless documenting a non-obvious external invariant or regulatory/protocol requirement that cannot be expressed in types, naming, or lint rules. Never write comments to justify a workaround or narrate what code does.
- **Do not create unsolicited Markdown or documentation files** to explain decisions, summarize changes, or invent new rules unless explicitly asked.

### 4. Verification Before Completion

- **Verify behavior, not just compilation:** Whenever runnable tools, test harnesses, CLIs, dev servers, or browser/UI inspection tools are available, exercise the affected user flow end-to-end and verify the resulting state.
- **Check state transitions and edge cases:** Confirm that state changes match intended user-facing behavior and do not regress latency, responsiveness, or existing invariants.
- **Provide concrete proof:** When finishing a task, briefly state what checks, commands, or runtime verifications were executed and confirmed.

### 5. Documentation & Changelog — Final Step of Every Change

Docs are part of the change, not follow-up work. After the code is verified
(rule 4) and merged with CI green, update the existing docs to describe the
new current state — before starting the next ticket:

- `CHANGELOG.md` `[Unreleased]` — an entry for the merged change, matching the
  existing section style (Added / Changed / Fixes / Refactoring / Testing).
- `docs/ARCHITECTURE.md` — when the data model, request flow, filtering
  pipeline, or migration/environment model changed.
- `docs/solutions/<bugs|features>/` — a root-cause writeup for non-trivial
  bugs and integrations (see "Solved Problems" below).
- `README.md` — updated at the end of a task whenever the change makes it
  relevant: user-facing behavior, setup/env, scripts, pages, or structure.
  Skip when a task genuinely cannot affect it (internal refactors, fixes with
  no surface change).
- GitHub issue + Project #3 board card — closed/updated alongside the merge.

This maintains existing docs; it does not license unsolicited new narrative
files (rule 3 still applies). `docs/implementation-progress.md` was retired on
2026-12-11: its open items all live on GitHub issues + Project #3 cards, and
verification evidence lives in issue/PR comments, `docs/solutions/` writeups,
and the CHANGELOG. Do not recreate it.

## Work Process (per ticket)

1. Read the issue; plan against the current code before editing.
2. Branch off `main` (worktree for parallel work); implement under the rules
   above — gates before commit.
3. Verify: unit tests, lint, build, `tsc`, `check:db-types`, plus e2e through
   the real path and a manual browser test of the affected flow.
4. Open a PR; run an independent agent review; address findings before merge.
5. Merge with CI green; close the issue and its board card (epics that stay open
   get a status comment + card status, not closure). Keep board⇄issue parity:
   every open issue has a card on Project #3, created when the issue is filed.
6. **Last step:** update docs + CHANGELOG + README (when relevant) per rule 5,
   then confirm main CI.

## Project Notes

- Next.js 16 + Supabase ATS aggregator
- Multi-tenant: shared raw_jobs → per-user pipeline (date filter → settings → Gemini → score)
- Cron scrapes ATS APIs → raw_jobs table → users see personalized results on dashboard
- Two pipelines: "local" (Egypt) and "global" (worldwide remote). "visa" was collapsed to "global".
- DB migrations: apply with `supabase db push` (project is linked; `SUPABASE_ACCESS_TOKEN` in `.env.local`). The production registry `supabase_migrations.schema_migrations` is kept in sync with `supabase/migrations/`, so hand-applying migrations in the SQL editor is off the table — except destructive one-off runs in `supabase/manual-migrations/`.

### Code Quality Rules

- **NEVER use `any` (or `as any`)** anywhere in the codebase. All typings must be strict. Use `unknown` and type guards.
- Comments describe **current behavior**, not history. No "FIX #", "Bug N", "Feature Request N", or "Tier N" labels.
- No self-referential comment tags like "I1:", "I2:" etc — describe what the test/code does.

### Quality gate checklist (post-task)

Run after EVERY task completion — no exceptions (triggers: after_task_completion,
before_commit, before_push, ci_pipeline). Folded in from the former
`skills/quality-gate` skill doc; ALL items must pass:

1. **Type safety** — `tsc --noEmit` zero errors; no `any` / `as any` anywhere in
   `src/`; no loose `Record<string, *>` where a specific type exists.
2. **Single source of truth** — no duplicate type definitions across files;
   constants derive from canonical types (e.g. `Record<CanonicalType, string>`);
   no removed/deprecated enum values in runtime code.
3. **Dead code removal** — no unused types, interfaces, files, imports, or exports.
4. **Comment hygiene** — comments describe CURRENT behavior only: no historical
   references (`FIX #`, `Bug N`, `Feature Request N`, `Tier N`, `used to`,
   `previously`, `formerly`, `no longer`, `had been`, `was a`, `were`,
   `recreated`, `the original`, `PR #`) and no self-referential tags (`I1:`, `I2:`, …).
5. **Test coverage** — all tests pass; no skipped tests without an implementation
   plan; tests import from canonical types, not barrels when direct is clearer.
6. **Build & lint** — build zero errors; lint zero errors (the zero-warning goal
   applies to new code — the repo carries a small number of pre-existing warnings);
   tests pass.
7. **Duplication check** — no duplicate type definitions for the same concept;
   constants derive from canonical types.

Enforcement points in this repo: `.husky/pre-commit` runs `tsc --noEmit` +
lint-staged; `.husky/pre-push` runs vitest + the `database.types.ts` drift gate;
CI runs lint, vitest, build (with Next's built-in type check), and the
Playwright smoke suite. Drift-detection greps, run manually when auditing:

```bash
grep -rn "FIX #\|Bug [0-9]\|used to\|previously\|no longer" src/ --include="*.ts" --include="*.tsx"
grep -rn "as any\|: any\b" src/ --include="*.ts" --include="*.tsx"
```

Escape hatch: only bypass with explicit user approval — "I know this violates
quality-gate, proceed anyway".

### Git Rules

- **NEVER push without explicit user confirmation**
- Always run `pnpm run test`, `pnpm run lint`, and `pnpm run build` before committing
- Use worktree for parallel work: `git worktree add -b <branch> ../<dir> main`
- Run `pnpm install` in each worktree before building/testing
- **Worktree cleanup is mandatory (strict):** once a worktree's task is integrated and verified — or abandoned — remove the worktree immediately (`git worktree remove <path>`, or the worktree tool) and delete its branch. Confirm with `git worktree list` that only the main checkout remains, and state that confirmation in the task summary. Never leave stale worktrees behind.
- **Parallel worktrees must be conflict-free:** each active worktree gets a strictly disjoint file scope (no two active worktrees editing the same shared files). Shared registration files, migrations, DB pushes, docs/CHANGELOG updates, PRs, and merges are serialized by the primary session.

### Testing

- Unit tests: `src/lib/__tests__/*.test.ts` — mock Supabase, test route handlers directly via HTTP Request objects
- Run: `pnpm test`
- Mock pattern: helper returns a thenable chain; `await` resolves to `{ data, error }`

### Windows Quirks

- `/usr/bin/sh` is a broken Windows stub — use `bash` in husky hooks
- `~` resolves to `C:\Users\<user>` (not AppData\Local\hermes)

### Solved Problems

- `docs/solutions/<category>/` — root-cause writeups for non-trivial bugs and
  integrations (bugs/, features/).
  Check here before re-investigating something that smells like it's happened
  before.

### Data Flow

- cron → fetchCompany() → processJobs() → raw_jobs (global table)
- user opens dashboard → jr_get_filtered_raw_jobs_for_profile RPC (date + workplace/employment/location filter in SQL) → passesQuickTextCandidate → passesSettingsGate → passesGlobalModeGate → filterJobsWithGemini (persistent user_job_gemini_reviews cache) → scoreJob → user_jobs_cache
- Email sent from cron after scrape: per-user pre-Gemini candidate jobs (scored, top-10,
  deduped via `user_emailed_job_candidates`); users with nothing new receive no email at all
  (the generic "scan complete" fallback was removed in #153)

### Security

- Salary route: sanitize user input before ilike (strip % and \_)
- Workable detail fetch: 30s timeout
- DELETE company: clean up raw_jobs first

## Login / Auth

### Current State

- App has **only Google OAuth** login (`signInWithOAuth`) — no email/password, no OTP
- Login page (`src/app/login/page.tsx`) — single "Continue with Google" button
- Auth callback (`src/app/auth/callback/route.ts`) — exchanges code, upserts user_profiles, redirects to /onboarding or /dashboard
- Proxy (`src/proxy.ts`, the Next.js 16 replacement for `middleware.ts`; the `middleware.ts` convention is deprecated) — matcher covers /onboarding, /dashboard, /admin, /pipeline, /salary, /settings, /tracker. Unauthenticated requests redirect to `/login?next=…`; users with `is_active = false` are signed out and redirected to `/login?error=blocked`. Public paths: `/`, `/login`, `/submit` (a logged-in user hitting /login goes to /dashboard).
- Onboarding enforcement is client-side: `(protected)/layout.tsx` passes `onboardingComplete` into `OnboardingGuard` (`src/app/(protected)/OnboardingGuard.tsx`), which redirects to /onboarding only when the flag is explicitly `false`.

## How to Test Auth (working)

1. Ensure `.env.local` has `E2E_TEST_SECRET` and `TEST_USER_EMAIL`
2. Start dev server: `node_modules/.bin/next dev -p 3000`
3. Create a test HTML page in `public/` that POSTs to `/api/test/e2e-login` with `x-e2e-secret` header, then redirects to `/dashboard`
4. Navigate browser to the test page and click the button
5. Verify: dashboard loads with user email + "Sign out" button visible
6. **Important:** `browser_console` returns `null` for async operations — use test HTML pages or check `document.cookie` synchronously after an await
7. The route uses `generateLink({ type: "magiclink" })` + `verifyOtp({ type: "magiclink", token_hash })` — cookies are set automatically via `createServerClient()`'s `setAll` mechanism

## Lesson Learned — Why Previous Attempts Failed

The code was NEVER broken. The e2e-login route at `src/app/api/test/e2e-login/route.ts` was always correct. Every failure was environmental:

1. **Wrong E2E_TEST_SECRET** — A truncated secret was hardcoded in the test HTML. The real secret is 64 chars. The route returned `{ error: "not found" }` on every request.
2. **Missing .env.local** — The worktree had no `.env.local`, so `E2E_TEST_SECRET` was undefined → route 404s.
3. **No node_modules** — `pnpm install` hadn't been run in the worktree.
4. **Wrong Next.js version** — bare `npx next` resolves to whatever version npx fetches, not the project's pinned version. Always run the pinned binary, `node_modules/.bin/next` (currently Next.js 16.4.5; earlier notes claiming v14.2.35 were wrong — the project has been on 16.x since the proxy.ts migration).
5. **Never verified cookie landed** — Test HTML used `window.location.href = '/dashboard'` immediately after fetch without checking `document.cookie` first.

**The rule for future work:**

- Before modifying ANY code, verify: `.env.local` exists, `node_modules` installed, dev server running with `node_modules/.bin/next`
- Before claiming something doesn't work, test with `curl` first (eliminates browser issues)
- If a route returns `{ ok: true }` but browser doesn't stay authenticated, check `document.cookie` before navigating
- Don't rewrite working code unless you've identified the specific root cause
- **The e2e-login route works as-is. Do not modify it.**

## Key Constraints

- Cannot use Google OAuth in automated testing (bot detection, real credentials needed)
- Supabase `signInWithPassword` does NOT set cookies in route handlers (SSR `setAll` fails silently)
- `E2E_TEST_SECRET` must match exactly between server env and client request

## Open Questions / TODO
