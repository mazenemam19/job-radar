import { test, expect } from "@playwright/test";

test.use({ storageState: "e2e/.auth/user.json" });

test.describe("i18n — English/German interface", () => {
  test("toggles English/German with html lang, cookie persistence, and no phone-width overflow", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/settings");

    const html = page.locator("html");
    const englishButton = page.getByRole("button", { name: "English", exact: true });
    const germanButton = page.getByRole("button", { name: "Deutsch", exact: true });

    await expect(html).toHaveAttribute("lang", "en");
    await expect(englishButton).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Save settings", exact: true })).toBeVisible({
      timeout: 20_000,
    });

    await germanButton.click();
    await expect(html).toHaveAttribute("lang", "de");
    await expect(germanButton).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: "Einstellungen speichern", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "English", exact: true })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    const localeCookie = (await context.cookies()).find((cookie) => cookie.name === "locale");
    expect(localeCookie?.value).toBe("de");

    const mainWidth = await page
      .locator("main")
      .evaluate((main) => main.getBoundingClientRect().width);
    expect(mainWidth).toBeLessThanOrEqual(375);

    await page.reload();
    await expect(html).toHaveAttribute("lang", "de");
    await expect(
      page.getByRole("button", { name: "Einstellungen speichern", exact: true }),
    ).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole("button", { name: "English", exact: true }).click();
    await expect(html).toHaveAttribute("lang", "en");
    await expect(page.getByRole("button", { name: "Save settings", exact: true })).toBeVisible();
  });

  test("falls back to English for an unsupported locale cookie", async ({ page, context }) => {
    await context.addCookies([
      {
        name: "locale",
        value: "fr",
        url: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
      },
    ]);
    await page.goto("/settings");

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("button", { name: "Save settings", exact: true })).toBeVisible({
      timeout: 20_000,
    });
  });
});
