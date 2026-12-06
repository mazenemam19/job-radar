/**
 * Auth redirect coverage for the route guard (src/proxy.ts) and the
 * server-side role/blocked checks.
 *
 * Part 1: unauthenticated requests to protected routes redirect to /login.
 *
 * Part 2: the non-admin → /dashboard redirect lives in
 * src/app/(protected)/admin/layout.tsx, not in the proxy.
 *
 * Part 3: the blocked-user (is_active) check runs in the proxy because the
 * (protected) layout is a cached dynamic segment — Next's Router Cache can
 * serve a soft client-side navigation from a previously-rendered layout
 * without re-running the server component, so a user blocked mid-session
 * would otherwise keep access until the cache entry expires. The layout
 * keeps its own copy of the check as a fallback.
 *
 * Onboarding enforcement is NOT covered here: it is a client-side guard
 * (OnboardingGuard) whose failure mode is a UX bug, not a security one.
 * Nothing in this file's AUTH_FILE fixture is mid-onboarding
 * (global-setup.ts always sets onboardingComplete: true), so that flow
 * belongs in a spec that logs in as a genuinely incomplete user.
 *
 * Part 3 flips the shared test account's is_active, which triggers
 * signOut({ scope: "global" }) in the proxy — that revokes every session
 * the account has, including the one already in AUTH_FILE. afterAll
 * therefore mints a fresh session into AUTH_FILE; restoring the flag alone
 * leaves AUTH_FILE pointed at a permanently dead session and breaks every
 * later spec. Safe to mutate the shared account because
 * playwright.config.ts runs workers: 1 / fullyParallel: false.
 */

import { test, expect, request as pwRequest } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

const AUTH_FILE = path.join(__dirname, ".auth", "user.json");
const hasAuth = fs.existsSync(AUTH_FILE);

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
const SECRET = process.env.E2E_TEST_SECRET;
const EMAIL = process.env.TEST_USER_EMAIL;
const canTestBlocking = !!SECRET && !!EMAIL;

// Logs the shared test account in via /api/test/e2e-login, bypassing the
// real app flows entirely (same approach global-setup.ts already uses).
// Returns the storage state for the NEW session this call mints — caller
// decides whether to apply those cookies to a page or just rely on the
// DB-row side effect (e.g. flipping is_active under an already-open tab).
async function e2eLogin(overrides: { onboardingComplete?: boolean; isActive?: boolean }) {
  const ctx = await pwRequest.newContext({ baseURL: BASE_URL });
  const res = await ctx.post("/api/test/e2e-login", {
    headers: { "x-e2e-secret": SECRET! },
    data: { onboardingComplete: true, ...overrides },
  });
  if (!res.ok()) {
    throw new Error(`e2e-login failed: ${res.status()} ${await res.text()}`);
  }
  const state = await ctx.storageState();
  await ctx.dispose();
  return state;
}

// Update the test profile without minting another magic-link session. The
// blocked-user test needs its browser's current session to remain valid until
// the proxy sees the now-inactive profile.
async function updateE2eProfile(overrides: { onboardingComplete?: boolean; isActive?: boolean }) {
  const ctx = await pwRequest.newContext({ baseURL: BASE_URL });
  const res = await ctx.post("/api/test/e2e-login", {
    headers: { "x-e2e-secret": SECRET! },
    data: { onboardingComplete: true, ...overrides, updateOnly: true },
  });
  if (!res.ok()) {
    throw new Error(`e2e test-profile update failed: ${res.status()} ${await res.text()}`);
  }
  await ctx.dispose();
}

// ---------------------------------------------------------------------------
// Part 1: Unauthenticated redirects
// ---------------------------------------------------------------------------

test.describe("middleware — unauthenticated redirects", () => {
  // Force-clear any storage state so these run without any auth cookies.
  test.use({ storageState: { cookies: [], origins: [] } });

  const protectedRoutes = ["/dashboard", "/settings", "/tracker", "/salary", "/admin"];

  for (const route of protectedRoutes) {
    test(`GET ${route} without session → redirected to /login`, async ({ page }) => {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login/);
    });
  }

  test("login page itself is publicly reachable", async ({ page }) => {
    await page.goto("/login");
    await expect(page).toHaveURL(/\/login/);
    // The button exists — this also catches a broken login page at route level.
    await expect(page.getByRole("button", { name: /continue with google/i })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Part 2: Authenticated non-admin cannot access /admin
// ---------------------------------------------------------------------------

test.describe("middleware — authenticated non-admin access control", () => {
  test.use({
    storageState: hasAuth ? AUTH_FILE : { cookies: [], origins: [] },
  });

  test("non-admin user hitting /admin is redirected to /dashboard", async ({ page }) => {
    // Skip cleanly when no auth state was produced by global-setup.
    // This preserves the unauthenticated tests above while not blocking CI
    // on the local-dev case where TEST_USER_* vars aren't set.
    if (!hasAuth) {
      test.skip();
      return;
    }

    await page.goto("/admin");

    // The middleware should bounce a non-admin user to /dashboard.
    // If this lands on /admin, the gate is broken.
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("authenticated user is NOT redirected back to /login from /dashboard", async ({ page }) => {
    if (!hasAuth) {
      test.skip();
      return;
    }

    await page.goto("/dashboard");
    await expect(page).not.toHaveURL(/\/login/);
  });
});

// ---------------------------------------------------------------------------
// Part 3: Blocked user is caught on the next request even via a soft,
// client-side nav — not just on a hard refresh.
// ---------------------------------------------------------------------------

test.describe("middleware — blocked user redirect", () => {
  test.afterAll(async () => {
    if (!canTestBlocking) return;
    // Restoring is_active alone is NOT enough. The test below triggers
    // middleware's signOut({ scope: "global" }) for this account, which
    // revokes EVERY session that account has — including the one
    // global-setup.ts already minted into AUTH_FILE before this file ever
    // ran. That session is now permanently dead, not just blocked. Every
    // later spec file using test.use({ storageState: AUTH_FILE }) needs a
    // genuinely fresh session, not a restored flag on a revoked one.
    const state = await e2eLogin({ isActive: true });
    fs.writeFileSync(AUTH_FILE, JSON.stringify(state, null, 2));
  });

  test("user blocked mid-session is redirected on next in-app nav, not just on refresh", async ({
    page,
  }) => {
    test.skip(!canTestBlocking, "requires TEST_USER_EMAIL / E2E_TEST_SECRET");

    // Next.js prefetches in-viewport <Link>s automatically, and the
    // sidebar nav is always in viewport. Without this, a prefetch issued
    // before we flip is_active below could get reused at click time,
    // making this test flaky in a way that has nothing to do with whether
    // the fix actually works. Forcing every nav to hit the server fresh
    // is what makes this a real regression test instead of a coin flip.
    await page.route("**/*", (route) => {
      const headers = route.request().headers();
      if (headers["next-router-prefetch"]) return route.abort();
      return route.continue();
    });

    const state = await e2eLogin({ isActive: true });
    await page.context().addCookies(state.cookies);

    await page.goto("/dashboard");
    await expect(page).not.toHaveURL(/\/login/);

    // Real in-app link click — soft client-side navigation, not page.goto.
    // This warms the (protected) layout's Router Cache entry exactly the
    // way the original onboarding bug got warmed.
    const nav = page.locator('nav[aria-label="Main navigation"]');
    await nav.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings/);

    // Simulate an admin blocking this account mid-session without minting a
    // new token. The browser keeps its valid session while only the DB row
    // changes underneath it, exactly like a real admin action would.
    await updateE2eProfile({ isActive: false });

    // Another soft nav to a sibling route under the same layout: a cached
    // layout must not be reused here — the blocked user must bounce to
    // /login, not land on /tracker.
    await nav.getByRole("link", { name: "Tracker" }).click();

    // The security invariant is that the now-blocked user cannot reach
    // Tracker. In a production RSC navigation, Next may normalize the
    // proxy's `/login?error=blocked` redirect to `/login?next=/tracker`
    // after the sign-out cookie is applied, so the optional explanatory
    // query string is not a stable contract for this test.
    await expect(page).toHaveURL(/\/login/);
    await expect(page).not.toHaveURL(/\/tracker/);
  });
});
