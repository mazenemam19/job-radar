// Read-only Arbeitnow evaluation report.
// Usage: ts-node -r tsconfig-paths/register --project tsconfig.scripts.json scripts/arbeitnow-evaluation-report.ts \
//   [--window-start ISO] [--window-end ISO] [--labels path.json]
import * as dotenv from "dotenv";
dotenv.config({ path: process.env.ARBEITNOW_REPORT_ENV_FILE ?? ".env.local" });

import * as fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import {
  normalizeSearchProfile,
  EMPTY_SEARCH_PROFILE,
  GERMANY_PILOT_SEARCH_PROFILE,
} from "../src/lib/search-profile";
import { hashPrompt } from "../src/lib/gemini-review-cache";
import { filterWorkAuthorizationBlacklistTerms } from "../src/lib/job-signals";
import {
  buildArbeitnowEvaluationReport,
  serializeArbeitnowEvaluationReport,
} from "../src/lib/arbeitnow-evaluation-report";
import { loadArbeitnowEvaluationData } from "../src/lib/arbeitnow-evaluation-loader";
import {
  ARBEITNOW_AUDIT_LABELS,
  ARBEITNOW_DAY_MS,
  ARBEITNOW_DEFAULT_WINDOW_DAYS,
  type ArbeitnowAuditLabel,
  type ArbeitnowAuditLabelInput,
} from "../src/lib/arbeitnow-evaluation-types";
import type { Database } from "../src/lib/database.types";
import type {
  JobSearchProfile,
  ResolvedSettings,
  ScoringWeights,
  SeniorityLevel,
} from "../src/lib/types";

type DefaultSettingsRow = Database["public"]["Tables"]["default_settings"]["Row"];

interface CliOptions {
  windowStart: string;
  windowEnd: string;
  labelsPath: string | null;
}

function fail(message: string): never {
  throw new Error(message);
}

const ALLOWED_CLI_FLAGS = new Set(["--window-start", "--window-end", "--labels"]);
const ZONED_TIMESTAMP_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/i;

function parseArgValues(argv: readonly string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      fail(`Invalid argument near ${key ?? ""}`);
    }
    if (!ALLOWED_CLI_FLAGS.has(key)) fail(`Unknown argument: ${key}`);
    if (values.has(key)) fail(`Duplicate argument: ${key}`);
    values.set(key, value);
  }
  return values;
}

function resolveCliWindow(
  startArg: string | null,
  endArg: string | null,
  nowMs: number,
): { windowStart: string; windowEnd: string } {
  if (startArg === null && endArg === null) {
    return {
      windowStart: new Date(nowMs - ARBEITNOW_DEFAULT_WINDOW_DAYS * ARBEITNOW_DAY_MS).toISOString(),
      windowEnd: new Date(nowMs).toISOString(),
    };
  }
  if (startArg === null || endArg === null) fail("Provide both --window-start and --window-end");
  const startMs = Date.parse(startArg);
  const endMs = Date.parse(endArg);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) fail("Window timestamps must be valid ISO");
  if (
    !ZONED_TIMESTAMP_PATTERN.test(startArg.trim()) ||
    !ZONED_TIMESTAMP_PATTERN.test(endArg.trim())
  ) {
    fail("Window timestamps must include an explicit UTC zone (Z or offset)");
  }
  if (startMs > endMs) fail("--window-start must be <= --window-end");
  return {
    windowStart: new Date(startMs).toISOString(),
    windowEnd: new Date(endMs).toISOString(),
  };
}

function parseArgs(argv: readonly string[], nowMs: number): CliOptions {
  const values = parseArgValues(argv);
  const window = resolveCliWindow(
    values.get("--window-start") ?? null,
    values.get("--window-end") ?? null,
    nowMs,
  );
  return { ...window, labelsPath: values.get("--labels") ?? null };
}

function isAuditLabel(value: unknown): value is ArbeitnowAuditLabel {
  return typeof value === "string" && (ARBEITNOW_AUDIT_LABELS as readonly string[]).includes(value);
}

function parseLabelsFile(path: string | null): ArbeitnowAuditLabelInput[] | undefined {
  if (!path) return undefined;
  const parsed: unknown = JSON.parse(fs.readFileSync(path, "utf8"));
  if (!Array.isArray(parsed)) fail("Labels file must be a JSON array of { jobId, label }");
  const labels: ArbeitnowAuditLabelInput[] = [];
  for (const item of parsed) {
    if (typeof item !== "object" || item === null) fail("Invalid label entry");
    const record = item as Record<string, unknown>;
    if (typeof record.jobId !== "string" || !isAuditLabel(record.label)) {
      fail("Invalid label entry; expected { jobId: string, label: allowed label }");
    }
    labels.push({ jobId: record.jobId, label: record.label });
  }
  return labels;
}

const FALLBACK_GEMINI_PROMPT = `You are a job filter for a Senior React/Next.js engineer. Evaluate each job listing on whether it's a genuine fit for this profile, based on seniority, relevant tech stack, and role type.`;

function parseWeights(value: unknown): ScoringWeights {
  if (typeof value !== "object" || value === null)
    return { skill: 0.6, recency: 0.3, relocation: 0.1 };
  const record = value as Record<string, unknown>;
  const skill = typeof record.skill === "number" ? record.skill : 0.6;
  const recency = typeof record.recency === "number" ? record.recency : 0.3;
  const relocation = typeof record.relocation === "number" ? record.relocation : 0.1;
  const total = skill + recency + relocation;
  if (total === 0) return { skill: 0.6, recency: 0.3, relocation: 0.1 };
  if (Math.abs(total - 1) < 0.001) return { skill, recency, relocation };
  return {
    skill: skill / total,
    recency: recency / total,
    relocation: relocation / total,
  };
}

function resolveSettings(row: DefaultSettingsRow, profile: JobSearchProfile): ResolvedSettings {
  return {
    expert_skills: row.expert_skills,
    secondary_skills: row.secondary_skills,
    bonus_skills: row.bonus_skills,
    job_age_days: row.job_age_days,
    pipeline_local: row.pipeline_local,
    pipeline_global: row.pipeline_global,
    junior_keywords: row.junior_keywords,
    mid_keywords: row.mid_keywords,
    senior_keywords: row.senior_keywords,
    staff_keywords: row.staff_keywords,
    seniority_levels: row.seniority_levels.filter(
      (level): level is SeniorityLevel =>
        level === "junior" || level === "mid" || level === "senior" || level === "staff",
    ),
    gemini_filter_prompt: row.gemini_filter_prompt ?? FALLBACK_GEMINI_PROMPT,
    scoring_weights: parseWeights(row.scoring_weights),
    score_denominator: row.score_denominator,
    excluded_keywords: row.excluded_keywords,
    blacklisted_locations: filterWorkAuthorizationBlacklistTerms(row.blacklisted_locations),
    required_keywords: row.required_keywords,
    global_mode_blocked_regions: row.global_mode_blocked_regions,
    global_mode_allowed_locations: row.global_mode_allowed_locations,
    email_alerts_enabled: row.email_alerts_enabled ?? true,
    salary_reminder_enabled: row.salary_reminder_enabled,
    search_profile: normalizeSearchProfile(profile) ?? structuredClone(EMPTY_SEARCH_PROFILE),
  };
}

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) fail("Missing Supabase URL/service role key");
  const db = createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const nowMs = Date.now();
  const generatedAt = new Date(nowMs).toISOString();
  const options = parseArgs(process.argv.slice(2), nowMs);
  const labels = parseLabelsFile(options.labelsPath);

  const defaultsResult = await db.from("default_settings").select("*").eq("id", 1).single();
  if (defaultsResult.error) fail(defaultsResult.error.message);
  const defaults = defaultsResult.data as unknown as DefaultSettingsRow;
  const germanySettings = resolveSettings(defaults, GERMANY_PILOT_SEARCH_PROFILE);
  const unrestrictedSettings = resolveSettings(defaults, EMPTY_SEARCH_PROFILE);
  const promptHash = hashPrompt(germanySettings.gemini_filter_prompt);

  const loaded = await loadArbeitnowEvaluationData(db, {
    windowStart: options.windowStart,
    windowEnd: options.windowEnd,
    promptHash,
  });
  if (loaded.error) fail(loaded.error);

  const report = buildArbeitnowEvaluationReport({
    generatedAt,
    windowStart: options.windowStart,
    windowEnd: options.windowEnd,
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
    auditLabels: labels,
    query: loaded.query,
  });

  process.stdout.write(`${serializeArbeitnowEvaluationReport(report)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
