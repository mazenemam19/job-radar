import { NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dbErrorResponse, catchErrorResponse } from "@/lib/api-errors";

export async function DELETE() {
  const user = await getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const db = createAdminClient();

  const { data: callerProfile, error: callerError } = await db
    .from("user_profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (callerError) return dbErrorResponse("account:DELETE:caller_profile", callerError);

  if (callerProfile?.role === "admin") {
    const { count, error: countError } = await db
      .from("user_profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin");
    if (countError) return dbErrorResponse("account:DELETE:admin_count", countError);

    if ((count ?? 0) <= 1) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "You're the only admin. Promote another user to admin before deleting your account.",
        },
        { status: 400 },
      );
    }
  }

  const { error: trackerError } = await db.from("tracker_entries").delete().eq("user_id", user.id);
  if (trackerError) return dbErrorResponse("account:DELETE:tracker_entries", trackerError);

  const { error: salaryError } = await db.from("salary_reports").delete().eq("user_id", user.id);
  if (salaryError) return dbErrorResponse("account:DELETE:salary_reports", salaryError);

  const { error: cacheError } = await db.from("user_jobs_cache").delete().eq("user_id", user.id);
  if (cacheError) return dbErrorResponse("account:DELETE:user_jobs_cache", cacheError);

  const { error: settingsError } = await db.from("user_settings").delete().eq("user_id", user.id);
  if (settingsError) return dbErrorResponse("account:DELETE:user_settings", settingsError);

  const { error: profileError } = await db.from("user_profiles").delete().eq("id", user.id);
  if (profileError) return dbErrorResponse("account:DELETE:user_profiles", profileError);

  try {
    const { error: authError } = await db.auth.admin.deleteUser(user.id);
    if (authError) {
      return dbErrorResponse("account:DELETE:auth_user", authError);
    }
  } catch (err) {
    return catchErrorResponse("account:DELETE:auth_user", err);
  }

  return NextResponse.json({ ok: true });
}
