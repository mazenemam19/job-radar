import type { DomainCounts, WorkableCooldownEntry, WorkableBudgetConfig } from "@/types";
import type { JobMode } from "@/lib/types";
import type { Json } from "@/lib/database.types";

let workableBlockedCache: WorkableCooldownEntry[] = [];
let domainCountsCache: DomainCounts | null = null;
let stateLoaded = false;

function loadDomainCounts(): DomainCounts {
  if (domainCountsCache) return domainCountsCache;
  if (!stateLoaded) {
    console.warn(
      "[ats-utils] loadDomainCounts() called before loadWorkableStateFromDB() — " +
        "starting this run's delta from zero. Harmless for domain_counts itself " +
        "(the flush is additive, not an overwrite), but it means Workable cooldown/" +
        "budget state wasn't loaded either, since both share this same load step.",
    );
  }
  return {};
}

export function trackDomainRequest(url: string): void {
  try {
    const host = new URL(url).host || "unknown";
    const counts = loadDomainCounts();
    counts[host] = (counts[host] ?? 0) + 1;
    domainCountsCache = counts;
  } catch {}
}

const DEFAULT_BUDGET: WorkableBudgetConfig = { global: 999, local: 999 };
let workableBudget: WorkableBudgetConfig = { ...DEFAULT_BUDGET };
const workableUsedByMode: Record<JobMode, number> = { global: 0, local: 0 };

export function resetWorkableUsed(mode?: JobMode): void {
  if (mode) workableUsedByMode[mode] = 0;
  else {
    workableUsedByMode.global = 0;
    workableUsedByMode.local = 0;
  }
}

export function setWorkableBudgetConfig(config: Partial<WorkableBudgetConfig>): void {
  workableBudget = { ...DEFAULT_BUDGET, ...config };
  resetWorkableUsed();
}

export function getWorkableBudget(): WorkableBudgetConfig {
  return workableBudget;
}

export function getWorkableUsed(mode: JobMode): number {
  return workableUsedByMode[mode];
}

export function incrementWorkableUsed(mode: JobMode): void {
  workableUsedByMode[mode] += 1;
}

export async function loadWorkableStateFromDB(): Promise<void> {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const db = createAdminClient();
  const { data, error } = await db
    .from("app_config")
    .select("workable_blocked, workable_budget")
    .eq("id", 1)
    .single();
  if (error) {
    console.error("[ats-utils] loadWorkableStateFromDB select failed:", error.message);
    return;
  }
  stateLoaded = true;
  if (data?.workable_blocked) {
    workableBlockedCache = (data.workable_blocked as unknown as WorkableCooldownEntry[]).filter(
      (e) => new Date(e.until).getTime() > Date.now(),
    );
  }
  if (data?.workable_budget) {
    workableBudget = {
      ...DEFAULT_BUDGET,
      ...(data.workable_budget as Partial<WorkableBudgetConfig>),
    };
  }
}

export async function flushDomainCountsToDB(): Promise<void> {
  if (!domainCountsCache || Object.keys(domainCountsCache).length === 0) {
    console.log("[ats-utils] flushDomainCountsToDB: nothing to flush, skipping");
    return;
  }
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const db = createAdminClient();
  const { error } = await db.rpc("increment_domain_counts", {
    increments: domainCountsCache as unknown as Json,
  });
  if (error) {
    console.error("[ats-utils] flushDomainCountsToDB rpc failed:", error.message);
    return;
  }
  console.log(
    `[ats-utils] flushDomainCountsToDB: flushed ${Object.keys(domainCountsCache).length} hosts`,
  );
  domainCountsCache = null;
}

export async function flushWorkable429sToDB(): Promise<void> {
  const slugs = getWorkable429SlugsThisRun();
  if (slugs.length === 0) {
    console.log("[ats-utils] flushWorkable429sToDB: no 429s this run, skipping");
    return;
  }
  markWorkableSlugsBlocked24h(slugs);

  const { createAdminClient } = await import("@/lib/supabase/admin");
  const db = createAdminClient();
  const { error } = await db
    .from("app_config")
    .update({
      workable_blocked: workableBlockedCache as unknown as Json,
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1);
  if (error) {
    console.error("[ats-utils] flushWorkable429sToDB update failed:", error.message);
  } else {
    console.log(`[ats-utils] flushWorkable429sToDB: blocked ${slugs.length} slug(s)`);
  }
}

function setWorkableBlocked(slug: string, until: Date): void {
  const iso = until.toISOString();
  const existing = workableBlockedCache.find((e) => e.slug === slug);
  if (existing) existing.until = iso;
  else workableBlockedCache.push({ slug, until: iso });
}

export function isWorkableBlocked(slug: string): boolean {
  const entry = workableBlockedCache.find((e) => e.slug === slug);
  if (!entry) return false;
  return new Date(entry.until).getTime() > Date.now();
}

const workable429SlugsThisRun = new Set<string>();
export function getWorkable429SlugsThisRun(): string[] {
  return Array.from(workable429SlugsThisRun);
}
const WORKABLE_COOLDOWN_MIN_MS = 20 * 3600e3;
const WORKABLE_COOLDOWN_MAX_MS = 28 * 3600e3;

export function markWorkableSlugsBlocked24h(slugs: string[]): void {
  for (const slug of slugs) {
    const jitterMs =
      WORKABLE_COOLDOWN_MIN_MS +
      Math.random() * (WORKABLE_COOLDOWN_MAX_MS - WORKABLE_COOLDOWN_MIN_MS);
    setWorkableBlocked(slug, new Date(Date.now() + jitterMs));
  }
}

export function markWorkable429(slug: string): void {
  workable429SlugsThisRun.add(slug);
  setWorkableBlocked(slug, new Date(Date.now() + 864e5));
}
