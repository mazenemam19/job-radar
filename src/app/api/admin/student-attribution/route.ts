import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getDefaultSettings } from "@/lib/settings";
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

function enabledModes(settings: ResolvedSettings): JobMode[] {
  const modes: JobMode[] = [];
  if (settings.pipeline_local) modes.push("local");
  if (settings.pipeline_global) modes.push("global");
  return modes;
}

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  const defaults = await getDefaultSettings();
  const settings: ResolvedSettings = {
    ...defaults,
    gemini_filter_prompt: defaults.gemini_filter_prompt ?? "",
  };
  const modes = enabledModes(settings);

  if (modes.length === 0) {
    const report = buildStudentAttributionReport({
      generatedAt: new Date().toISOString(),
      profileLabel: "default_settings",
      settings,
      jobs: [],
      targetCountryCode: "DE",
    });
    return NextResponse.json({ ok: true, data: report });
  }

  const db = createAdminClient();
  const { data, error } = await db
    .from("raw_jobs")
    .select(RAW_JOB_COLUMNS)
    .in("mode", modes)
    .order("fetched_at", { ascending: false })
    .limit(REPORT_JOB_LIMIT);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const jobs = ((data ?? []) as unknown as RawJob[]).map((job) => ({
    ...job,
    posted_at: job.posted_at ?? job.fetched_at,
  }));

  const report = buildStudentAttributionReport({
    generatedAt: new Date().toISOString(),
    profileLabel: "default_settings",
    settings,
    jobs,
    targetCountryCode: "DE",
  });

  return NextResponse.json({ ok: true, data: report });
}
