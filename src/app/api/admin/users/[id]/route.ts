import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth";
import { dbErrorResponse } from "@/lib/api-errors";
import type { Database } from "@/lib/database.types";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const { id } = await params;
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  delete body.role;
  delete body.id;
  delete body.email;

  const patch: Database["public"]["Tables"]["user_profiles"]["Update"] = {};
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;

  if (!Object.keys(patch).length) {
    return NextResponse.json({ ok: false, error: "Nothing to update" }, { status: 400 });
  }

  if (id === admin.id && patch.is_active === false) {
    return NextResponse.json(
      { ok: false, error: "Cannot deactivate your own account" },
      { status: 400 },
    );
  }

  const db = createAdminClient();
  const { data, error } = await db
    .from("user_profiles")
    .update(patch)
    .eq("id", id)
    .select()
    .single();

  if (error) return dbErrorResponse("admin/users/[id]:PATCH", error);
  if (!data) return NextResponse.json({ ok: false, error: "User not found" }, { status: 404 });

  return NextResponse.json({ ok: true, data });
}
