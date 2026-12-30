import { getEffectiveTimestamp } from "./student-attribution-report";
import {
  ARBEITNOW_DAY_MS,
  type ArbeitnowEnumerationSummary,
  type ArbeitnowObservationBatch,
  type ArbeitnowSlugSummary,
} from "./arbeitnow-evaluation-types";
import type { RawJob } from "./types";

export function extractArbeitnowSlug(job: Pick<RawJob, "url">): string | null {
  try {
    const parsed = new URL(job.url.trim());
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1];
    if (!last) return null;
    const decoded = decodeURIComponent(last).trim().toLowerCase();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function buildSlugSummary(
  jobs: readonly Pick<RawJob, "id" | "url">[],
): ArbeitnowSlugSummary {
  const slugRows = new Map<string, string[]>();
  const ids = new Set<string>();
  let fetchedSlugRows = 0;
  let missingSlugRows = 0;
  for (const job of jobs) {
    ids.add(job.id);
    const slug = extractArbeitnowSlug(job);
    if (!slug) {
      missingSlugRows++;
      continue;
    }
    fetchedSlugRows++;
    const rows = slugRows.get(slug);
    if (rows) rows.push(job.id);
    else slugRows.set(slug, [job.id]);
  }
  const duplicateGroups = [...slugRows.values()].filter((rows) => rows.length > 1);
  const duplicateSlugRows = duplicateGroups.reduce((sum, rows) => sum + (rows.length - 1), 0);
  return {
    fetchedRows: jobs.length,
    fetchedSlugRows,
    uniqueSlugs: slugRows.size,
    duplicateSlugRows,
    duplicateSlugGroups: duplicateGroups.length,
    missingSlugRows,
    uniqueCanonicalIds: ids.size,
    slugSource: "url_path_last_segment",
  };
}

function normalizeTimestamp(value: string): string {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}

function buildObservationBatches(
  jobs: readonly Pick<RawJob, "fetched_at">[],
): ArbeitnowObservationBatch[] {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    const key = normalizeTimestamp(job.fetched_at);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([fetchedAt, rowCount]) => ({ fetchedAt, rowCount }));
}

function buildGaps(batches: readonly ArbeitnowObservationBatch[]) {
  const gaps = [];
  for (let index = 1; index < batches.length; index++) {
    const fromMs = Date.parse(batches[index - 1].fetchedAt);
    const toMs = Date.parse(batches[index].fetchedAt);
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) continue;
    gaps.push({
      fromFetchedAt: batches[index - 1].fetchedAt,
      toFetchedAt: batches[index].fetchedAt,
      gapHours: (toMs - fromMs) / 3_600_000,
    });
  }
  return gaps;
}

function effectiveRange(
  jobs: readonly Pick<RawJob, "posted_at" | "fetched_at" | "date_unknown">[],
): { oldestMs: number | null; newestMs: number | null } {
  let oldestMs: number | null = null;
  let newestMs: number | null = null;
  for (const job of jobs) {
    const ms = Date.parse(getEffectiveTimestamp(job));
    if (Number.isNaN(ms)) continue;
    if (oldestMs === null || ms < oldestMs) oldestMs = ms;
    if (newestMs === null || ms > newestMs) newestMs = ms;
  }
  return { oldestMs, newestMs };
}

export function buildEnumerationSummary(
  jobs: readonly Pick<RawJob, "fetched_at" | "posted_at" | "date_unknown">[],
  windowEndMs: number,
): ArbeitnowEnumerationSummary {
  const batches = buildObservationBatches(jobs);
  const gaps = buildGaps(batches);
  const { oldestMs, newestMs } = effectiveRange(jobs);
  return {
    observationBatches: batches,
    enumerationGaps: gaps,
    maxGapHours: gaps.length ? Math.max(...gaps.map((gap) => gap.gapHours)) : null,
    oldestEnumeratedEffectiveAt: oldestMs === null ? null : new Date(oldestMs).toISOString(),
    newestEnumeratedEffectiveAt: newestMs === null ? null : new Date(newestMs).toISOString(),
    oldestEnumeratedAgeDays: oldestMs === null ? null : (windowEndMs - oldestMs) / ARBEITNOW_DAY_MS,
  };
}
