import { NextResponse, type NextRequest } from "next/server";
import { getUser, createServerClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dbErrorResponse, catchErrorResponse } from "@/lib/api-errors";
import { sourceCountryCodeFromFlag } from "@/lib/constants";
import type { SourceCountryOption } from "@/lib/types";
import {
  resolveUserSettings,
  saveUserSettings,
  initializeUserSettingsForSignup,
} from "@/lib/settings";

export async function GET() {
  const user = await getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const [resolved, db, catalogResult] = await Promise.all([
    resolveUserSettings(user.id),
    createServerClient(),
    createAdminClient().from("ats_companies").select("country, country_flag").eq("is_active", true),
  ]);
  if (catalogResult.error) {
    return dbErrorResponse("settings:GET:ats_companies", catalogResult.error);
  }
  const catalogCompanies = catalogResult.data;

  const sourceCountriesByCode = new Map<string, SourceCountryOption>();
  for (const company of catalogCompanies ?? []) {
    const code = sourceCountryCodeFromFlag(company.country_flag);
    if (!code) continue;
    const name = company.country.trim();
    const existing = sourceCountriesByCode.get(code);
    if (
      !existing ||
      name.length > existing.name.length ||
      (name.length === existing.name.length && name < existing.name)
    ) {
      sourceCountriesByCode.set(code, { code, name, flag: company.country_flag });
    }
  }
  const sourceCountries = Array.from(sourceCountriesByCode.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  const { data: rawSettings, error: rawSettingsError } = await db
    .from("user_settings")
    .select("*")
    .eq("user_id", user.id)
    .single();
  if (rawSettingsError && rawSettingsError.code !== "PGRST116") {
    return dbErrorResponse("settings:GET:user_settings", rawSettingsError);
  }

  const { data: profile, error: profileError } = await db
    .from("user_profiles")
    .select("email, gemini_api_key, onboarding_complete")
    .eq("id", user.id)
    .single();
  if (profileError) return dbErrorResponse("settings:GET:user_profile", profileError);

  return NextResponse.json({
    ok: true,
    data: {
      resolved,
      raw: rawSettings ?? null,
      profile: {
        email: profile?.email,
        has_gemini_key: Boolean(profile?.gemini_api_key),
        onboarding_complete: profile?.onboarding_complete,
      },
      source_countries: sourceCountries,
    },
  });
}

export async function PATCH(request: NextRequest) {
  const user = await getUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  delete body.role;

  const db = await createServerClient();

  if ("gemini_api_key" in body) {
    const key = typeof body.gemini_api_key === "string" ? body.gemini_api_key.trim() : null;

    const { error: keyError } = await db
      .from("user_profiles")
      .update({ gemini_api_key: key || null })
      .eq("id", user.id);

    if (keyError) {
      return dbErrorResponse("settings:PATCH", keyError);
    }

    delete body.gemini_api_key;
  }

  if (body.onboarding_complete === true) {
    const { error: onboardingError } = await db
      .from("user_profiles")
      .update({ onboarding_complete: true })
      .eq("id", user.id);
    if (onboardingError) {
      return dbErrorResponse("settings:PATCH:onboarding_complete", onboardingError);
    }

    try {
      await initializeUserSettingsForSignup(user.id);
    } catch (err) {
      return catchErrorResponse("settings:PATCH:initialize_defaults", err);
    }

    delete body.onboarding_complete;
  }

  if (Object.keys(body).length > 0) {
    try {
      await saveUserSettings(user.id, body as Parameters<typeof saveUserSettings>[1]);
    } catch (err) {
      return catchErrorResponse("settings:PATCH", err);
    }
  }

  const { error: cacheError } = await db
    .from("user_jobs_cache")
    .update({ cached_at: "2000-01-01T00:00:00Z" })
    .eq("user_id", user.id);
  if (cacheError) return dbErrorResponse("settings:PATCH:invalidate_cache", cacheError);

  return NextResponse.json({ ok: true });
}
