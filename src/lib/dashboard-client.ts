import type { ScoredJob, FilterMode, SearchLocationPreference } from "@/lib/types";
import type { MessageKey } from "@/lib/i18n";
import { COUNTRY_FLAGS } from "@/lib/constants";

export interface ModeGrouping {
  /** ISO country codes the user targets. Empty (or absent) keeps the legacy
   *  pipeline-mode grouping. */
  targetCountryCodes: string[];
}

function isTargetCountry(job: ScoredJob, targets: Set<string>): boolean {
  return Boolean(job.country_code) && targets.has((job.country_code ?? "").toUpperCase());
}

export function computeModeCounts(
  jobs: ScoredJob[],
  grouping?: ModeGrouping,
): Record<string, number> {
  if (grouping && grouping.targetCountryCodes.length > 0) {
    const targets = new Set(grouping.targetCountryCodes.map((code) => code.toUpperCase()));
    return jobs.reduce(
      (acc, j) => {
        const key = isTargetCountry(j, targets) ? "local" : "global";
        return { ...acc, [key]: (acc[key] ?? 0) + 1 };
      },
      {} as Record<string, number>,
    );
  }
  return jobs.reduce(
    (acc, j) => ({ ...acc, [j.mode]: (acc[j.mode] ?? 0) + 1 }),
    {} as Record<string, number>,
  );
}

export function filterJobsByMode(
  jobs: ScoredJob[],
  mode: FilterMode,
  grouping?: ModeGrouping,
): ScoredJob[] {
  if (mode === "all") return jobs;
  if (grouping && grouping.targetCountryCodes.length > 0) {
    const targets = new Set(grouping.targetCountryCodes.map((code) => code.toUpperCase()));
    return jobs.filter((job) =>
      mode === "local" ? isTargetCountry(job, targets) : !isTargetCountry(job, targets),
    );
  }
  return jobs.filter((j) => j.mode === mode);
}

/**
 * Tab labels for the visible grouping. A user with target countries sees their
 * market by name (or a neutral local label for multiple targets) and the
 * complement as "Elsewhere"; without targets the legacy pipeline grouping keeps
 * the same wording as the job-card mode badges.
 */
export function tabLabels(
  locations: SearchLocationPreference[],
  t: (key: MessageKey) => string,
): {
  local: string;
  global: string;
} {
  if (locations.length === 0) {
    return { local: t("dashboard.tab.regional"), global: t("dashboard.tab.worldwide") };
  }
  if (locations.length === 1) {
    const [only] = locations;
    const flag = COUNTRY_FLAGS[only.country_code] ?? "";
    return {
      local: flag ? `${flag} ${only.country_name}` : only.country_name,
      global: t("dashboard.tab.elsewhere"),
    };
  }
  return { local: t("dashboard.tab.local"), global: t("dashboard.tab.elsewhere") };
}
