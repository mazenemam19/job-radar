import React from "react";
import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import LocaleProvider from "@/components/i18n/LocaleProvider";
import { getMessages, LOCALE_COOKIE, resolveRequestLocale } from "@/lib/i18n";
import "./globals.css";

export const metadata: Metadata = {
  title: "Job Radar",
  description:
    "A personal job aggregator scraping career pages of companies known to sponsor visas. Direct. No aggregators.",
};

export const viewport: Viewport = {
  themeColor: "#0f172a",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const locale = resolveRequestLocale(
    cookieStore.get(LOCALE_COOKIE)?.value,
    headerStore.get("accept-language"),
  );

  return (
    <html lang={locale}>
      <body>
        <LocaleProvider locale={locale} messages={getMessages(locale)}>
          {children}
        </LocaleProvider>
      </body>
    </html>
  );
}
