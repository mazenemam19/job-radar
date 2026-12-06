import { createHash } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

export function hashPrompt(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}

export type CachedDecision = { pass: boolean; reason: string | null };

export async function loadCachedDecisions(
  db: SupabaseClient<Database>,
  userId: string,
  jobIds: string[],
  promptHash: string,
): Promise<Map<string, CachedDecision>> {
  const decisions = new Map<string, CachedDecision>();
  if (jobIds.length === 0) return decisions;

  const { data, error } = await db
    .from("user_job_gemini_reviews")
    .select("job_id, gemini_pass, gemini_reason")
    .eq("user_id", userId)
    .eq("prompt_hash", promptHash)
    .in("job_id", jobIds);

  if (error) {
    console.error("[gemini] Failed to load review cache, treating as empty:", error.message);
    return decisions;
  }

  for (const row of (data ?? []) as Array<{
    job_id: string;
    gemini_pass: boolean;
    gemini_reason: string | null;
  }>) {
    decisions.set(row.job_id, { pass: row.gemini_pass, reason: row.gemini_reason });
  }
  return decisions;
}

export async function persistDecisions(
  db: SupabaseClient<Database>,
  userId: string,
  promptHash: string,
  toPersist: Array<{ job_id: string; gemini_pass: boolean; gemini_reason: string | null }>,
): Promise<void> {
  if (toPersist.length === 0) return;

  const rows = toPersist.map((d) => ({
    user_id: userId,
    job_id: d.job_id,
    prompt_hash: promptHash,
    gemini_pass: d.gemini_pass,
    gemini_reason: d.gemini_reason,
    reviewed_at: new Date().toISOString(),
  }));

  // prettier-ignore
  // @ts-expect-error -- user_job_gemini_reviews isn't in the generated
  const { error } = await db.from("user_job_gemini_reviews").upsert(rows, { onConflict: "user_id,job_id" });

  if (error) {
    console.error("[gemini] Failed to persist review cache:", error.message);
  }
}
