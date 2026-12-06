import { NextResponse } from "next/server";
import { getUser, createServerClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { catchErrorResponse } from "@/lib/api-errors";
import { resolveUserSettings } from "@/lib/settings";
import { isCacheFresh } from "@/lib/runner";
import { buildFeed, enabledModes, shouldServeDashboardCache } from "@/lib/dashboard-route";
import { fetchFilteredRawJobs } from "@/lib/raw-jobs-query";
import type { ScoredJob, PipelineLog } from "@/lib/types";
import type { Json } from "@/lib/database.types";

export const maxDuration = 60;

export async function GET(request: Request) {
  const requestDeadlineAt = Date.now() + 50_000;
  const user = await getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const db = await createServerClient();
  const adminDb = createAdminClient();

  db.from("user_profiles")
    .update({ last_active_at: new Date().toISOString() })
    .eq("id", user.id)
    .then(() => {});

  const [settings, { data: profile }] = await Promise.all([
    resolveUserSettings(user.id),
    db.from("user_profiles").select("gemini_api_key").eq("id", user.id).single(),
  ]);

  const forceRebuild = new URL(request.url).searchParams.get("rebuild") === "1";
  const fresh = await isCacheFresh(user.id);

  if (shouldServeDashboardCache(fresh, forceRebuild)) {
    const { data: cache } = await db
      .from("user_jobs_cache")
      .select("jobs, pipeline_log, cached_at")
      .eq("user_id", user.id)
      .single();

    if (cache) {
      return NextResponse.json({
        ok: true,
        data: {
          jobs: cache.jobs as unknown as ScoredJob[],
          pipeline_log: cache.pipeline_log as unknown as PipelineLog,
          cached_at: cache.cached_at,
          from_cache: true,
          settings,
        },
      });
    }
  }

  let rawJobsResult;
  try {
    rawJobsResult = await fetchFilteredRawJobs(enabledModes(settings), settings);
  } catch (err) {
    return catchErrorResponse("dashboard:GET:fetchFilteredRawJobs", err);
  }

  const { finalJobs, pipelineLog } = await buildFeed(
    rawJobsResult.jobs,
    rawJobsResult.funnel,
    settings,
    profile?.gemini_api_key,
    user.id,
    db,
    requestDeadlineAt,
  );

  const { data: appConfig } = await adminDb
    .from("app_config")
    .select("last_cron_at")
    .eq("id", 1)
    .single();

  await db.from("user_jobs_cache").upsert(
    {
      user_id: user.id,
      jobs: finalJobs as unknown as NonNullable<Json>,
      cached_at: new Date().toISOString(),
      raw_pool_version: appConfig?.last_cron_at ?? null,
      pipeline_log: pipelineLog as unknown as NonNullable<Json>,
    },
    { onConflict: "user_id" },
  );

  return NextResponse.json({
    ok: true,
    data: {
      jobs: finalJobs,
      pipeline_log: pipelineLog,
      cached_at: pipelineLog.cached_at,
      from_cache: false,
      settings,
    },
  });
}
