import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.E2E_TEST_SECRET;
  if (!expectedSecret) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const providedSecret = request.headers.get("x-e2e-secret");
  if (!providedSecret || providedSecret !== expectedSecret) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const email = process.env.TEST_USER_EMAIL;
  if (!email) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const onboardingComplete = body?.onboardingComplete ?? true;
  const isActive = body?.isActive ?? true;
  const updateOnly = body?.updateOnly === true;

  const admin = createAdminClient();

  if (updateOnly) {
    const { data: profile, error: profileLookupError } = await admin
      .from("user_profiles")
      .select("id")
      .eq("email", email)
      .single();

    if (profileLookupError || !profile) {
      console.error("[test/e2e-login] could not find test profile:", profileLookupError?.message);
      return NextResponse.json({ error: "could not find test profile" }, { status: 500 });
    }

    const { error: profileUpdateError } = await admin
      .from("user_profiles")
      .update({
        onboarding_complete: onboardingComplete,
        is_active: isActive,
        last_active_at: new Date().toISOString(),
      })
      .eq("id", profile.id);

    if (profileUpdateError) {
      console.error("[test/e2e-login] could not update test profile:", profileUpdateError.message);
      return NextResponse.json({ error: "could not update test profile" }, { status: 500 });
    }

    return NextResponse.json({ ok: true, userId: profile.id });
  }

  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });

  if (linkError || !linkData) {
    console.error("[test/e2e-login] generateLink failed:", linkError?.message);
    return NextResponse.json({ error: "could not create test session" }, { status: 500 });
  }

  const tokenHash = linkData.properties?.hashed_token;
  if (!tokenHash) {
    return NextResponse.json({ error: "no token returned from generateLink" }, { status: 500 });
  }

  const supabase = await createServerClient();
  const { data: sessionData, error: verifyError } = await supabase.auth.verifyOtp({
    type: "magiclink",
    token_hash: tokenHash,
  });

  if (verifyError || !sessionData.session) {
    console.error("[test/e2e-login] verifyOtp failed:", verifyError?.message);
    return NextResponse.json({ error: "could not verify test session" }, { status: 500 });
  }

  const userId = sessionData.session.user.id;
  const { error: profileError } = await admin.from("user_profiles").upsert(
    {
      id: userId,
      email,
      onboarding_complete: onboardingComplete,
      is_active: isActive,
      last_active_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );

  if (profileError) {
    console.error("[test/e2e-login] profile upsert failed:", profileError.message);
    return NextResponse.json({ error: "could not set up test profile" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, userId });
}
