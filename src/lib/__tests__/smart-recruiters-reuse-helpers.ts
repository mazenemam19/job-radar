import { vi } from "vitest";
import { canonicalPostingId } from "../canonical-posting-id";

export const REUSE_NOW = new Date("2026-12-30T12:00:00.000Z");
export const REUSE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const REUSE_SLUG = "LendiGroup1";

export interface KnownRow {
  id: string;
  description: string;
  description_hydrated_at: string | null;
}

export function postingUrl(id: string, slug = REUSE_SLUG): string {
  return `https://jobs.smartrecruiters.com/${slug}/${id}`;
}

export function knownKey(id: string, slug = REUSE_SLUG): string {
  return canonicalPostingId("smartrecruiters", `sr_${slug}_${id}`, postingUrl(id, slug));
}

export function isoOffset(ms: number): string {
  return new Date(REUSE_NOW.getTime() + ms).toISOString();
}

export function makeSelectChain(rows: KnownRow[]) {
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.range.mockResolvedValue({ data: rows, error: null });
  return chain;
}

export async function seedKnown(
  mockDb: { from: ReturnType<typeof vi.fn> },
  rows: KnownRow[],
): Promise<void> {
  mockDb.from.mockImplementation((table: string) => {
    if (table !== "raw_jobs") throw new Error(`unexpected table ${table}`);
    return makeSelectChain(rows);
  });
  const { loadKnownSmartRecruitersJobsFromDB } = await import("../sources/ats/known-jobs");
  await loadKnownSmartRecruitersJobsFromDB();
}

export function makeUpdateChain(
  handler: (payload: Record<string, unknown>, ids: string[]) => Promise<{ error: unknown }>,
) {
  const chain = { update: vi.fn(), in: vi.fn() };
  chain.update.mockImplementation((payload: Record<string, unknown>) => {
    chain.in.mockImplementation((_column: string, ids: string[]) => handler(payload, ids));
    return chain;
  });
  return chain;
}
