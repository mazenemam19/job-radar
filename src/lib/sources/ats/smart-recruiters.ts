/**
 * SmartRecruiters list contract:
 * - GET https://api.smartrecruiters.com/v1/companies/{slug}/postings
 *   (https://developers.smartrecruiters.com/docs/endpoints#postings) accepts
 *   `limit` and `offset` and returns strict `ListResult` fields
 *   `{ totalFound, content, limit, offset }`.
 * - The live API caps a page at 100 items even when a larger limit is requested
 *   (observed: `limit=1000` returned 100), so the walk requests `limit=100`,
 *   advances `offset` by the server-confirmed returned item count, dedupes
 *   provider ids, and stops after `SMARTRECRUITERS_MAX_LIST_PAGES` pages.
 * - Rollback: `SMARTRECRUITERS_PAGING_DISABLED=1` returns to first-page
 *   enumeration while preserving parsing, reuse, stale fallback and hydration
 *   budgets.
 */
import type { ATSConfig, ATSRawInput, FetcherResult, SRJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { recordAtsCacheHitDetail } from "./request-telemetry";
import { processJobs } from "./job-processing";
import {
  employmentLabel,
  enumerateSmartRecruiters,
  smartRecruitersListingUrl,
  type DetailFailureReason,
  type SmartRecruitersWalkResult,
} from "./smart-recruiters-detail";
import {
  hydrateSelectedDueJobs,
  isSmartRecruitersReuseEnabled,
  planSmartRecruitersHydration,
  rememberHydratedOutcomes,
  resetSmartRecruitersDetailBudget,
  selectBudgetedDueJobs,
  SMARTRECRUITERS_DESCRIPTION_TTL_MS,
  SMARTRECRUITERS_DETAIL_CONCURRENCY,
  SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_COMPANY,
  SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_RUN,
  type HydrationCounts,
  type HydrationPlan,
  type ResolvedJobOutcome,
} from "./smart-recruiters-hydration";

export function isSmartRecruitersPagingEnabled(
  value: string | undefined = process.env.SMARTRECRUITERS_PAGING_DISABLED,
): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return true;
  return !["1", "true", "on", "yes"].includes(normalized);
}

export {
  parseSmartRecruitersDetail,
  SMARTRECRUITERS_LIST_PAGE_LIMIT,
  SMARTRECRUITERS_MAX_LIST_PAGES,
} from "./smart-recruiters-detail";
export type { SmartRecruitersDetailParseResult } from "./smart-recruiters-detail";
export {
  isSmartRecruitersReuseEnabled,
  resetSmartRecruitersDetailBudget,
  SMARTRECRUITERS_DESCRIPTION_TTL_MS,
  SMARTRECRUITERS_DETAIL_CONCURRENCY,
  SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_COMPANY,
  SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_RUN,
};

interface HydrationStats {
  detailRequests: number;
  due: number;
  dueNew: number;
  dueStale: number;
  ageStarved: number;
}

function walkNeedsWarning(walk: SmartRecruitersWalkResult): boolean {
  return walk.state !== "complete" || walk.pages > 1 || walk.returned !== walk.listed;
}

function walkWarning(walk: SmartRecruitersWalkResult): string {
  const reason = walk.reason ? ` reason=${walk.reason}` : "";
  return (
    `SmartRecruiters list: listed=${walk.listed} returned=${walk.returned} ` +
    `total=${walk.total} pages=${walk.pages} state=${walk.state}${reason}`
  );
}

function buildWarning(
  hydrationSummary: string,
  hasNonCleanOutcome: boolean,
  walk: SmartRecruitersWalkResult,
): string | null {
  if (!hasNonCleanOutcome && !walkNeedsWarning(walk)) return null;
  return `${hydrationSummary} | ${walkWarning(walk)}`;
}

function hydrationWarning(
  counts: HydrationCounts,
  reasons: Record<DetailFailureReason, number>,
): string {
  const staleNote =
    counts.staleFallback > 0 ? " — stale fallback retained prior nonblank descriptions" : "";
  const reuseNote =
    counts.cacheReused > 0 ? " — fresh known descriptions reused without detail requests" : "";
  return (
    `SmartRecruiters hydration: listed=${counts.listed} hydrated=${counts.hydrated} ` +
    `staleFallback=${counts.staleFallback} failed=${counts.failed} ` +
    `deferred=${counts.deferred} blankInvalid=${counts.blankInvalid} ` +
    `cacheReused=${counts.cacheReused} ` +
    `(http=${reasons.http} network=${reasons.network} json=${reasons.json} ` +
    `schema=${reasons.schema} blank=${reasons.blank}) budgetDeferred=${counts.budgetDeferred} ` +
    `detailRequests=${counts.detailRequests} due=${counts.due} dueNew=${counts.dueNew} ` +
    `dueStale=${counts.dueStale} ageStarved=${counts.ageStarved}` +
    `${staleNote}${reuseNote}`
  );
}

function recordFailureOutcome(
  outcome: { reason?: DetailFailureReason },
  counts: HydrationCounts,
  reasons: Record<DetailFailureReason, number>,
): void {
  if (!outcome.reason) {
    counts.budgetDeferred += 1;
    return;
  }
  counts.failed += 1;
  reasons[outcome.reason] += 1;
  if (outcome.reason === "schema" || outcome.reason === "blank") counts.blankInvalid += 1;
}

function toRawInput(r: SRJob, c: ATSConfig, mode: JobMode, description: string): ATSRawInput {
  return {
    id: `${mode}_sr_${c.slug}_${r.id}`,
    title: r.name,
    location: r.location.fullLocation ?? "",
    url: smartRecruitersListingUrl(c.slug, r.id),
    postedAt: r.releasedDate,
    description,
    employmentType: employmentLabel(r.typeOfEmployment) ?? r.employmentType ?? undefined,
    workplaceType: r.workplaceType ?? undefined,
  };
}

function recordOutcome(
  outcome: ResolvedJobOutcome | undefined,
  r: SRJob,
  c: ATSConfig,
  mode: JobMode,
  counts: HydrationCounts,
  reasons: Record<DetailFailureReason, number>,
  rawInputs: ATSRawInput[],
): void {
  if (!outcome) {
    recordFailureOutcome({ reason: "network" }, counts, reasons);
    counts.deferred += 1;
    return;
  }
  switch (outcome.kind) {
    case "hydrated":
      counts.hydrated += 1;
      rawInputs.push(toRawInput(r, c, mode, outcome.description));
      return;
    case "reused":
      counts.cacheReused += 1;
      recordAtsCacheHitDetail();
      rawInputs.push(toRawInput(r, c, mode, outcome.description));
      return;
    case "stale":
      counts.staleFallback += 1;
      recordFailureOutcome(outcome, counts, reasons);
      rawInputs.push(toRawInput(r, c, mode, outcome.description));
      return;
    case "deferred":
      counts.deferred += 1;
      recordFailureOutcome(outcome, counts, reasons);
      return;
  }
}

function collectOutcomes(
  content: SRJob[],
  outcomes: Array<ResolvedJobOutcome | undefined>,
  c: ATSConfig,
  mode: JobMode,
  stats: HydrationStats,
): {
  counts: HydrationCounts;
  rawInputs: ATSRawInput[];
  hydrationSummary: string;
  hasNonCleanOutcome: boolean;
} {
  const counts: HydrationCounts = {
    listed: content.length,
    hydrated: 0,
    cacheReused: 0,
    staleFallback: 0,
    failed: 0,
    deferred: 0,
    blankInvalid: 0,
    budgetDeferred: 0,
    detailRequests: stats.detailRequests,
    due: stats.due,
    dueNew: stats.dueNew,
    dueStale: stats.dueStale,
    ageStarved: stats.ageStarved,
  };
  const reasons: Record<DetailFailureReason, number> = {
    network: 0,
    http: 0,
    json: 0,
    schema: 0,
    blank: 0,
  };
  const rawInputs: ATSRawInput[] = [];
  content.forEach((r, index) => {
    recordOutcome(outcomes[index], r, c, mode, counts, reasons, rawInputs);
  });
  const hasNonCleanOutcome =
    counts.failed > 0 || counts.deferred > 0 || counts.staleFallback > 0 || counts.cacheReused > 0;
  return {
    counts,
    rawInputs,
    hydrationSummary: hydrationWarning(counts, reasons),
    hasNonCleanOutcome,
  };
}

function countAgeStarved(plan: HydrationPlan): number {
  let count = 0;
  for (const dueJob of plan.due) {
    if (!dueJob.expired) continue;
    const outcome = plan.outcomes[dueJob.index];
    if (outcome?.kind === "stale" && !outcome.reason) count += 1;
  }
  return count;
}

export async function fetchSmartRecruiters(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const walk = await enumerateSmartRecruiters(c, signal, isSmartRecruitersPagingEnabled());
  if (walk.error) {
    return {
      jobs: [],
      rawCount: 0,
      error: walk.error,
      warnings: [walkWarning(walk)],
      durationMs: Date.now() - t0,
      ok: false,
    };
  }

  const content = walk.content;
  const rawCount = content.length;
  const plan = planSmartRecruitersHydration(content, c, t0, isSmartRecruitersReuseEnabled());
  const dueStale = plan.due.filter((dueJob) => dueJob.expired).length;
  const dueNew = plan.due.length - dueStale;
  const selected = selectBudgetedDueJobs(plan, rawCount);
  const detailRequests = await hydrateSelectedDueJobs(selected, plan.outcomes, signal);
  rememberHydratedOutcomes(plan.outcomes, plan.knownKeysByIndex);

  const { counts, rawInputs, hydrationSummary, hasNonCleanOutcome } = collectOutcomes(
    content,
    plan.outcomes,
    c,
    mode,
    {
      detailRequests,
      due: plan.due.length,
      dueNew,
      dueStale,
      ageStarved: countAgeStarved(plan),
    },
  );
  const warning = buildWarning(hydrationSummary, hasNonCleanOutcome, walk);
  const usableCount = counts.hydrated + counts.cacheReused + counts.staleFallback;
  if (rawCount > 0 && usableCount === 0) {
    return {
      jobs: [],
      rawCount,
      error: `SmartRecruiters hydration failed for all ${rawCount} listed postings`,
      ...(warning ? { warnings: [warning] } : {}),
      durationMs: Date.now() - t0,
      ok: false,
    };
  }

  const processed = processJobs(rawInputs, c, mode);
  return {
    jobs: processed,
    rawCount,
    ...(warning ? { warnings: [warning] } : {}),
    durationMs: Date.now() - t0,
    ok: true,
  };
}
