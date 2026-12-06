/**
 * Covers the authenticated dashboard render path for a user who has
 * COMPLETED onboarding (the typical steady state for an existing account);
 * testing the onboarding flow itself needs a fresh account and is a
 * separate concern.
 *
 * A brand-new test account has no user_jobs_cache yet, so its first
 * dashboard load always hits the slow Gemini rebuild path the route budgets
 * with maxDuration=60 — hence the generous per-test timeouts.
 */

import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

const AUTH_FILE = path.join(__dirname, ".auth", "user.json");
const hasAuth = fs.existsSync(AUTH_FILE);

test.describe("dashboard — authenticated render", () => {
  test.use({
    storageState: hasAuth ? AUTH_FILE : { cookies: [], origins: [] },
  });

  test.beforeEach(async () => {
    if (!hasAuth) test.skip();
  });

  test("authenticated user lands on /dashboard (not bounced to /login or /onboarding)", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page).not.toHaveURL(/\/login/);
  });

  test("dashboard renders pipeline filter tabs", async ({ page }) => {
    // /api/dashboard declares maxDuration=60 for the first-load Gemini
    // rebuild path — a brand-new test account has no cache yet, so it
    // always hits that slow path on its first run.
    test.setTimeout(60_000);
    await page.goto("/dashboard");

    // The filter tabs render with role="tab"; a dashboard that fails to
    // render fails here.
    const tabs = page.getByRole("tab");
    await expect(tabs.first()).toBeVisible({ timeout: 45_000 });
  });

  test("dashboard renders at least one job card OR a meaningful empty state", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/dashboard");

    // Either there are job cards or there's an empty-state message.
    // Both are valid — the point is the page didn't crash.
    const jobCards = page.locator('[data-testid="job-card"]');
    const emptyState = page.getByText(/no jobs|nothing here|check back|empty/i);

    await expect(jobCards.or(emptyState).first()).toBeVisible({
      timeout: 45_000,
    });
  });

  test("job detail page loads without 500 for a real job id", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/dashboard");

    // Wait for at least one job card to appear.
    const firstCard = page.locator('[data-testid="job-card"]').first();
    const hasJobs = await firstCard
      .waitFor({ state: "visible", timeout: 45_000 })
      .then(() => true)
      .catch(() => false);
    if (!hasJobs) {
      test.skip(); // No jobs seeded — can't test the detail page.
      return;
    }

    // JobCard's title is a <Link href="/job/[id]"> at the top of the
    // <article>; clicking the article body hits the Details expand/collapse
    // button instead, which never navigates. Click the anchor specifically.
    const titleLink = firstCard.getByRole("link").first();
    await titleLink.click();

    // Should be on /job/[id] — not an error page.
    await expect(page).toHaveURL(/\/job\//, { timeout: 5_000 });
    await expect(page).not.toHaveURL(/\/error|\/500/);
    // A heading must be visible (job title or the Next.js not-found heading).
    await expect(page.getByRole("heading").first()).toBeVisible();
  });
});
