import type { ScoredJob, FilterMode } from "@/lib/types";

export function computeModeCounts(jobs: ScoredJob[]): Record<string, number> {
  return jobs.reduce(
    (acc, j) => ({ ...acc, [j.mode]: (acc[j.mode] ?? 0) + 1 }),
    {} as Record<string, number>,
  );
}

export function filterJobsByMode(jobs: ScoredJob[], mode: FilterMode): ScoredJob[] {
  return mode === "all" ? jobs : jobs.filter((j) => j.mode === mode);
}
