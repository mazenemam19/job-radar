import React from "react";
import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Job Radar",
  description:
    "A personal job aggregator scraping career pages of companies known to sponsor visas. Direct. No aggregators.",
};

export const viewport: Viewport = {
  themeColor: "#08080f",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
