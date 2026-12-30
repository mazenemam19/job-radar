import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { GERMANY_PILOT_SEARCH_PROFILE } from "@/lib/search-profile";
import { getDefaultSettings, resolveReportSettings } from "@/lib/settings";
import { buildStudentAttributionReport } from "@/lib/student-attribution-report";
import type { JobMode, RawJob, ResolvedSettings } from "@/lib/types";

const RAW_JOB_COLUMNS = [
  "id",
  "title",
  "company",
  "location",
  "country",
  "country_code",
  "city",
  "country_flag",
  "url",
  "description",
  "posted_at",
  "fetched_at",
  "date_unknown",
  "is_remote",
  "salary",
  "mode",
  "visa_sponsorship",
  "source_name",
  "ats_type",
  "created_at",
  "workplace_type",
  "employment_types",
  "source_country_code",
  "work_authorization_status",
  "work_authorization_evidence",
  "language_requirements",
  "language_evidence",
  "source_location",
].join(",");

const REPORT_JOB_LIMIT = 2000;
const PROFILE_LABEL = "germany_pilot_defaults";

function enabledModes(settings: ResolvedSettings): JobMode[] {
  const modes: JobMode[] = [];
  if (settings.pipeline_local) modes.push("local");
  if (settings.pipeline_global) modes.push("global");
  return modes;
}

function effectiveFreshFilter(cutoffIso: string): string {
  return [
    `and(date_unknown.eq.true,fetched_at.gte.${cutoffIso})`,
    `and(date_unknown.eq.false,posted_at.gte.${cutoffIso})`,
    `and(date_unknown.eq.false,posted_at.is.null,fetched_at.gte.${cutoffIso})`,
  ].join(",");
}

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  const defaults = await getDefaultSettings();
  const settings = resolveReportSettings(defaults, GERMANY_PILOT_SEARCH_PROFILE);
  const modes = enabledModes(settings);
  const generatedAt = new Date().toISOString();

  if (modes.length === 0) {
    const report = buildStudentAttributionReport({
      generatedAt,
      snapshotAt: generatedAt,
      profileLabel: PROFILE_LABEL,
      settings,
      jobs: [],
      targetCountryCode: "DE",
      query: { jobLimit: REPORT_JOB_LIMIT, truncated: false },
    });
    return NextResponse.json({ ok: true, data: report });
  }

  const cutoffIso = new Date(
    Date.parse(generatedAt) - Math.max(settings.job_age_days, 0) * 86_400_000,
  ).toISOString();

  const db = createAdminClient();
  const { data, error } = await db
    .from("raw_jobs")
    .select(RAW_JOB_COLUMNS)
    .in("mode", modes)
    .or(effectiveFreshFilter(cutoffIso))
    .order("fetched_at", { ascending: false })
    .limit(REPORT_JOB_LIMIT + 1);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const rows = (data ?? []) as unknown as RawJob[];
  const truncated = rows.length > REPORT_JOB_LIMIT;
  const jobs = rows.slice(0, REPORT_JOB_LIMIT).map((job) => ({
    ...job,
    posted_at: job.posted_at ?? job.fetched_at,
  }));

  const report = buildStudentAttributionReport({
    generatedAt,
    snapshotAt: generatedAt,
    profileLabel: PROFILE_LABEL,
    settings,
    jobs,
    targetCountryCode: "DE",
    query: { jobLimit: REPORT_JOB_LIMIT, truncated },
  });

  return NextResponse.json({ ok: true, data: report });
}
