import { createServerClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { NextResponse, type NextRequest } from "next/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=no_code", origin));
  }

  const supabase = await createServerClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user) {
    console.error("[auth/callback] Session exchange failed:", error?.message);
    return NextResponse.redirect(new URL("/login?error=auth_failed", origin));
  }

  const user = data.user;
  const db = createAdminClient();

  const { error: profileError } = await db.from("user_profiles").upsert(
    {
      id: user.id,
      email: user.email ?? "",
      last_active_at: new Date().toISOString(),
    },
    {
      onConflict: "id",
      ignoreDuplicates: false,
    },
  );

  if (profileError) {
    console.error("[auth/callback] Profile upsert error:", profileError.message);
  }

  const { data: profile } = await db
    .from("user_profiles")
    .select("onboarding_complete")
    .eq("id", user.id)
    .single();

  const destination = profile?.onboarding_complete
    ? next.startsWith("/")
      ? next
      : "/dashboard"
    : "/onboarding";

  return NextResponse.redirect(new URL(destination, origin));
}
