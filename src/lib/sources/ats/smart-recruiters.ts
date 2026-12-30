import type { ATSConfig, ATSRawInput, FetcherResult, SRJob } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetchJson } from "./http";
import { recordAtsCacheHitDetail } from "./request-telemetry";
import { processJobs } from "./job-processing";
import {
  isRecord,
  employmentLabel,
  stringOrNull,
  smartRecruitersListingUrl,
  type DetailFailureReason,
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
  type ResolvedJobOutcome,
} from "./smart-recruiters-hydration";

export { parseSmartRecruitersDetail } from "./smart-recruiters-detail";
export type { SmartRecruitersDetailParseResult } from "./smart-recruiters-detail";
export {
  isSmartRecruitersReuseEnabled,
  resetSmartRecruitersDetailBudget,
  SMARTRECRUITERS_DESCRIPTION_TTL_MS,
  SMARTRECRUITERS_DETAIL_CONCURRENCY,
  SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_COMPANY,
  SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_RUN,
};

function normalizeListItem(item: unknown): SRJob | null {
  if (!isRecord(item)) return null;
  const id = stringOrNull(item.id);
  const name = stringOrNull(item.name);
  const ref = stringOrNull(item.ref);
  if (!id || !name || !ref) return null;
  const fullLocation = isRecord(item.location)
    ? (stringOrNull(item.location.fullLocation) ?? "")
    : "";
  return {
    id,
    name,
    ref,
    location: { fullLocation },
    releasedDate: stringOrNull(item.releasedDate) ?? "",
    typeOfEmployment: employmentLabel(item.typeOfEmployment),
    employmentType: stringOrNull(item.employmentType),
    workplaceType: stringOrNull(item.workplaceType),
  };
}

function parseListResponse(data: unknown): { ok: true; content: SRJob[] } | { ok: false } {
  if (!isRecord(data) || !Array.isArray(data.content)) return { ok: false };
  const content: SRJob[] = [];
  for (const item of data.content) {
    const normalized = normalizeListItem(item);
    if (!normalized) return { ok: false };
    content.push(normalized);
  }
  return { ok: true, content };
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
    `schema=${reasons.schema} blank=${reasons.blank}) budgetDeferred=${counts.budgetDeferred}` +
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
): {
  counts: HydrationCounts;
  rawInputs: ATSRawInput[];
  warning: string | null;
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
    warning: hasNonCleanOutcome ? hydrationWarning(counts, reasons) : null,
  };
}

export async function fetchSmartRecruiters(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const url = `https://api.smartrecruiters.com/v1/companies/${c.slug}/postings`;
  const result = await safeFetchJson<unknown>(url, undefined, undefined, signal);

  if (!result.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: result.error,
      durationMs: Date.now() - t0,
      ok: false,
    };

  const list = parseListResponse(result.data);
  if (!list.ok)
    return {
      jobs: [],
      rawCount: 0,
      error: "Invalid SmartRecruiters list response shape",
      durationMs: Date.now() - t0,
      ok: false,
    };

  const { content } = list;
  const rawCount = content.length;
  const plan = planSmartRecruitersHydration(content, c, t0, isSmartRecruitersReuseEnabled());
  const selected = selectBudgetedDueJobs(plan, rawCount);
  await hydrateSelectedDueJobs(selected, plan.outcomes, signal);
  rememberHydratedOutcomes(plan.outcomes, plan.knownKeysByIndex);

  const { counts, rawInputs, warning } = collectOutcomes(content, plan.outcomes, c, mode);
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
