import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth";
import { dbErrorResponse } from "@/lib/api-errors";
import { buildCompanyPatch } from "@/lib/admin/build-company-patch";
import { missingPipeline } from "@/lib/companies-table";

type RouteContext = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, { params }: RouteContext) {
  const { id } = await params;
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const result = buildCompanyPatch(body);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  }

  const db = createAdminClient();

  const { data: current } = await db
    .from("ats_companies")
    .select("pipeline_local, pipeline_global, is_active")
    .eq("id", id)
    .single();

  if (current) {
    const merged = { ...current, ...result.patch };
    if (
      missingPipeline(
        Boolean(merged.is_active),
        Boolean(merged.pipeline_local),
        Boolean(merged.pipeline_global),
      )
    ) {
      return NextResponse.json(
        { ok: false, error: "An active company needs at least one pipeline (local or global)" },
        { status: 400 },
      );
    }
  }

  const { data, error } = await db
    .from("ats_companies")
    .update(result.patch)
    .eq("id", id)
    .select()
    .single();

  if (error) return dbErrorResponse("admin/companies/[id]:PUT", error);
  if (!data) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });

  return NextResponse.json({ ok: true, data });
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  const { id } = await params;
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });

  const db = createAdminClient();

  const { data: company } = await db
    .from("ats_companies")
    .select("name, ats")
    .eq("id", id)
    .single();

  if (company) {
    await db.from("raw_jobs").delete().eq("ats_type", company.ats).eq("company", company.name);
  }

  const { error } = await db.from("ats_companies").delete().eq("id", id);

  if (error) return dbErrorResponse("admin/companies/[id]:DELETE", error);
  return NextResponse.json({ ok: true });
}
