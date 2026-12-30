import type { ATSConfig, SRJob } from "@/types";
import type { DetailFailureReason, DetailOutcome } from "./smart-recruiters-detail";
import { fetchSmartRecruitersDetail, smartRecruitersListingUrl } from "./smart-recruiters-detail";
import {
  getKnownSmartRecruitersJob,
  rememberSmartRecruitersDescription,
  smartRecruitersDescriptionKey,
  type KnownSmartRecruitersJob,
} from "./known-jobs";

/**
 * SmartRecruiters hydration contract:
 * - A stored posting is reused only while its description is nonblank and
 *   `now - description_hydrated_at < 7 days`; the exact 7-day boundary and
 *   older are due.
 * - Unseen, blank, null-age, expired and failed-hydration postings hydrate
 *   through the detail endpoint. Unseen/blank work runs newest-first, then
 *   expired work oldest-first.
 * - Detail requests are bounded by min(listed, 100) per company and 100 per
 *   crawl run, with concurrency 5 and the shared host-lane and abort
 *   semantics from safeFetch. Full paginated listings hydrate all deduped
 *   postings through this same budget; overflow stays deferred and visible.
 *   Aborted runs never launch further requests.
 * - description_hydrated_at advances only after a 2xx response yields
 *   validated nonempty ad text; the runner flushes it after raw-job upsert.
 * - Rollback: SMARTRECRUITERS_REUSE_DISABLED=1 disables reuse skipping while
 *   preserving parsing, timestamps, stale fallback and nonblank safeguards.
 */
export const SMARTRECRUITERS_DESCRIPTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SMARTRECRUITERS_DETAIL_CONCURRENCY = 5;
export const SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_COMPANY = 100;
export const SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_RUN = 100;
const DETAIL_BATCH_PACING_MS = 500;

export type ResolvedJobOutcome =
  | { kind: "hydrated"; description: string }
  | { kind: "reused"; description: string }
  | { kind: "stale"; description: string; reason?: DetailFailureReason }
  | { kind: "deferred"; reason?: DetailFailureReason };

export interface DueJob {
  job: SRJob;
  index: number;
  knownKey: string;
  known: KnownSmartRecruitersJob | undefined;
  expired: boolean;
  expiredAtMs: number;
}

export interface HydrationPlan {
  outcomes: Array<ResolvedJobOutcome | undefined>;
  knownKeysByIndex: string[];
  due: DueJob[];
}

export interface HydrationCounts {
  listed: number;
  hydrated: number;
  cacheReused: number;
  staleFallback: number;
  failed: number;
  deferred: number;
  blankInvalid: number;
  budgetDeferred: number;
  detailRequests: number;
  due: number;
  dueNew: number;
  dueStale: number;
  ageStarved: number;
}

let globalDetailRequestsUsed = 0;

export function resetSmartRecruitersDetailBudget(): void {
  globalDetailRequestsUsed = 0;
}

export function isSmartRecruitersReuseEnabled(
  value: string | undefined = process.env.SMARTRECRUITERS_REUSE_DISABLED,
): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return true;
  return !["1", "true", "on", "yes"].includes(normalized);
}

export function isKnownNonblank(
  known: KnownSmartRecruitersJob | undefined,
): known is KnownSmartRecruitersJob {
  return Boolean(known && known.description.trim().length > 0);
}

function hydratedAtMsOf(known: KnownSmartRecruitersJob | undefined): number {
  if (!known?.hydratedAt) return Number.NaN;
  const parsed = Date.parse(known.hydratedAt);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isFreshKnownAge(ageMs: number, reuseEnabled: boolean): boolean {
  return (
    reuseEnabled &&
    Number.isFinite(ageMs) &&
    ageMs >= 0 &&
    ageMs < SMARTRECRUITERS_DESCRIPTION_TTL_MS
  );
}

function isExpiredKnownAge(ageMs: number): boolean {
  return Number.isFinite(ageMs) && ageMs >= SMARTRECRUITERS_DESCRIPTION_TTL_MS;
}

function releasedAtMs(r: SRJob): number {
  const parsed = Date.parse(r.releasedDate);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function sortDueJobs(due: DueJob[]): void {
  due.sort((a, b) => {
    if (a.expired !== b.expired) return a.expired ? 1 : -1;
    if (!a.expired) {
      const dateDiff = releasedAtMs(b.job) - releasedAtMs(a.job);
      if (dateDiff !== 0) return dateDiff;
    } else {
      const ageDiff = a.expiredAtMs - b.expiredAtMs;
      if (ageDiff !== 0) return ageDiff;
    }
    return a.job.id.localeCompare(b.job.id);
  });
}

export function planSmartRecruitersHydration(
  content: SRJob[],
  c: ATSConfig,
  nowMs: number,
  reuseEnabled: boolean,
): HydrationPlan {
  const outcomes: Array<ResolvedJobOutcome | undefined> = new Array(content.length);
  const knownKeysByIndex: string[] = new Array(content.length);
  const due: DueJob[] = [];

  content.forEach((r, index) => {
    const listingUrl = smartRecruitersListingUrl(c.slug, r.id);
    const knownKey = smartRecruitersDescriptionKey(c.slug, r.id, listingUrl);
    knownKeysByIndex[index] = knownKey;
    const knownEntry = getKnownSmartRecruitersJob(knownKey);
    const knownNonblank = isKnownNonblank(knownEntry) ? knownEntry : undefined;
    const hydratedAtMs = hydratedAtMsOf(knownNonblank);
    const ageMs = nowMs - hydratedAtMs;
    if (knownNonblank && isFreshKnownAge(ageMs, reuseEnabled)) {
      outcomes[index] = { kind: "reused", description: knownNonblank.description };
      return;
    }
    const expired = Boolean(knownNonblank) && isExpiredKnownAge(ageMs);
    due.push({
      job: r,
      index,
      knownKey,
      known: knownNonblank,
      expired,
      expiredAtMs: hydratedAtMs,
    });
  });

  sortDueJobs(due);
  return { outcomes, knownKeysByIndex, due };
}

function outcomeForDetail(
  known: KnownSmartRecruitersJob | undefined,
  detail: DetailOutcome,
): ResolvedJobOutcome {
  if (detail.kind === "hydrated") return { kind: "hydrated", description: detail.description };
  if (isKnownNonblank(known)) {
    return { kind: "stale", description: known.description, reason: detail.reason };
  }
  return { kind: "deferred", reason: detail.reason };
}

function notAttemptedOutcome(known: KnownSmartRecruitersJob | undefined): ResolvedJobOutcome {
  if (isKnownNonblank(known)) return { kind: "stale", description: known.description };
  return { kind: "deferred" };
}

function waitForPacing(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function selectBudgetedDueJobs(plan: HydrationPlan, rawCount: number): DueJob[] {
  const perCompanyCap = Math.min(rawCount, SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_COMPANY);
  const remainingRunBudget = Math.max(
    0,
    SMARTRECRUITERS_MAX_DETAIL_REQUESTS_PER_RUN - globalDetailRequestsUsed,
  );
  const selectedCount = Math.min(plan.due.length, perCompanyCap, remainingRunBudget);
  globalDetailRequestsUsed += selectedCount;
  for (const deferredJob of plan.due.slice(selectedCount)) {
    plan.outcomes[deferredJob.index] = notAttemptedOutcome(deferredJob.known);
  }
  return plan.due.slice(0, selectedCount);
}

export async function hydrateSelectedDueJobs(
  selected: DueJob[],
  outcomes: Array<ResolvedJobOutcome | undefined>,
  signal?: AbortSignal,
): Promise<number> {
  let cursor = 0;
  let attemptsLaunched = 0;
  while (cursor < selected.length && !signal?.aborted) {
    const batch = selected.slice(cursor, cursor + SMARTRECRUITERS_DETAIL_CONCURRENCY);
    cursor += batch.length;
    await Promise.all(
      batch.map(async (dueJob) => {
        if (signal?.aborted) {
          outcomes[dueJob.index] = notAttemptedOutcome(dueJob.known);
          return;
        }
        attemptsLaunched += 1;
        const detail = await fetchSmartRecruitersDetail(dueJob.job, signal);
        outcomes[dueJob.index] = outcomeForDetail(dueJob.known, detail);
      }),
    );
    if (cursor < selected.length) {
      const canContinue = await waitForPacing(DETAIL_BATCH_PACING_MS, signal);
      if (!canContinue) break;
    }
  }
  while (cursor < selected.length) {
    const dueJob = selected[cursor];
    cursor += 1;
    outcomes[dueJob.index] = notAttemptedOutcome(dueJob.known);
  }
  globalDetailRequestsUsed = Math.max(
    0,
    globalDetailRequestsUsed - (selected.length - attemptsLaunched),
  );
  return attemptsLaunched;
}

export function rememberHydratedOutcomes(
  outcomes: Array<ResolvedJobOutcome | undefined>,
  knownKeysByIndex: string[],
): void {
  const hydratedIndices = outcomes
    .map((_, index) => index)
    .filter((index) => outcomes[index]?.kind === "hydrated");
  if (hydratedIndices.length === 0) return;
  const hydratedAt = new Date().toISOString();
  for (const index of hydratedIndices) {
    const outcome = outcomes[index];
    if (outcome?.kind === "hydrated") {
      rememberSmartRecruitersDescription(knownKeysByIndex[index], outcome.description, hydratedAt);
    }
  }
}
