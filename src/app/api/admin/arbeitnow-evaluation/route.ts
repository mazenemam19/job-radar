import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getDefaultSettings, resolveReportSettings } from "@/lib/settings";
import { EMPTY_SEARCH_PROFILE, GERMANY_PILOT_SEARCH_PROFILE } from "@/lib/search-profile";
import { hashPrompt } from "@/lib/gemini-review-cache";
import {
  buildArbeitnowEvaluationReport,
  serializeArbeitnowEvaluationReport,
} from "@/lib/arbeitnow-evaluation-report";
import { loadArbeitnowEvaluationData } from "@/lib/arbeitnow-evaluation-loader";
import { ARBEITNOW_DAY_MS, ARBEITNOW_DEFAULT_WINDOW_DAYS } from "@/lib/arbeitnow-evaluation-types";

interface ResolvedWindow {
  windowStart: string;
  windowEnd: string;
}

function badRequest(message: string) {
  return NextResponse.json({ ok: false, error: message }, { status: 400 });
}

const ZONED_TIMESTAMP_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/i;

function parseWindowTimestamp(value: string): number | null {
  if (!ZONED_TIMESTAMP_PATTERN.test(value.trim())) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function defaultWindow(nowMs: number): ResolvedWindow {
  const defaultStart = nowMs - ARBEITNOW_DEFAULT_WINDOW_DAYS * ARBEITNOW_DAY_MS;
  return {
    windowStart: new Date(defaultStart).toISOString(),
    windowEnd: new Date(nowMs).toISOString(),
  };
}

function parseExplicitWindow(startParam: string, endParam: string): ResolvedWindow | string {
  const startMs = parseWindowTimestamp(startParam);
  const endMs = parseWindowTimestamp(endParam);
  if (startMs === null || endMs === null) {
    return "windowStart and windowEnd must be valid ISO timestamps";
  }
  if (startMs > endMs) {
    return "windowStart must be less than or equal to windowEnd";
  }
  return {
    windowStart: new Date(startMs).toISOString(),
    windowEnd: new Date(endMs).toISOString(),
  };
}

function resolveWindow(request: Request | undefined, nowMs: number): ResolvedWindow | string {
  const url = request ? new URL(request.url) : null;
  const startParam = url?.searchParams.get("windowStart") ?? null;
  const endParam = url?.searchParams.get("windowEnd") ?? null;
  if (startParam === null && endParam === null) return defaultWindow(nowMs);
  if (startParam === null || endParam === null) {
    return "Provide both windowStart and windowEnd as UTC ISO timestamps";
  }
  return parseExplicitWindow(startParam, endParam);
}

export async function GET(request?: Request) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  const nowMs = Date.now();
  const generatedAt = new Date(nowMs).toISOString();
  const window = resolveWindow(request, nowMs);
  if (typeof window === "string") return badRequest(window);

  const defaults = await getDefaultSettings();
  const germanySettings = resolveReportSettings(defaults, GERMANY_PILOT_SEARCH_PROFILE);
  const unrestrictedSettings = resolveReportSettings(defaults, EMPTY_SEARCH_PROFILE);
  const promptHash = hashPrompt(germanySettings.gemini_filter_prompt);

  const db = createAdminClient();
  const loaded = await loadArbeitnowEvaluationData(db, {
    windowStart: window.windowStart,
    windowEnd: window.windowEnd,
    promptHash,
  });
  if (loaded.error) {
    return NextResponse.json({ ok: false, error: loaded.error }, { status: 500 });
  }

  const report = buildArbeitnowEvaluationReport({
    generatedAt,
    windowStart: window.windowStart,
    windowEnd: window.windowEnd,
    profiles: [
      {
        label: "germany_pilot_defaults",
        settings: germanySettings,
        gemini: loaded.geminiDecisions,
      },
      {
        label: "defaults_no_search_profile",
        settings: unrestrictedSettings,
        gemini: loaded.geminiDecisions,
      },
    ],
    jobs: loaded.jobs,
    comparisonJobs: loaded.comparisonJobs,
    query: loaded.query,
  });

  return NextResponse.json({
    ok: true,
    data: JSON.parse(serializeArbeitnowEvaluationReport(report)) as unknown,
  });
}
