"use client";

import { useState } from "react";
import JobCard from "./JobCard";
import StrategyModal from "./StrategyModal";
import TrackerModal from "../tracker/TrackerModal";
import DashboardLoadingState from "./DashboardLoadingState";
import DashboardErrorState from "./DashboardErrorState";
import FilterTabs from "./FilterTabs";
import { useI18n } from "@/components/i18n/LocaleProvider";
import { useDashboardFeed } from "@/hooks/useDashboardFeed";
import { computeModeCounts, filterJobsByMode } from "@/lib/dashboard-client";
import { COUNTRY_FLAGS } from "@/lib/constants";
import type { ScoredJob, FilterMode, SearchLocationPreference } from "@/lib/types";

function localizedTabLabels(
  locations: SearchLocationPreference[],
  t: ReturnType<typeof useI18n>["t"],
): { local: string; global: string } {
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

export default function DashboardClient() {
  const { t } = useI18n();
  const {
    jobs,
    settings,
    pipelineLog,
    loading,
    rebuilding,
    error,
    fromCache,
    trackedIds,
    load,
    rebuild,
    markTracked,
  } = useDashboardFeed();
  const [filter, setFilter] = useState<FilterMode>("all");
  const [showLocationReview, setShowLocationReview] = useState(false);
  const [strategyJob, setStrategyJob] = useState<ScoredJob | null>(null);
  const [trackerJob, setTrackerJob] = useState<ScoredJob | null>(null);

  if (loading) return <DashboardLoadingState rebuilding={rebuilding} />;
  if (error) return <DashboardErrorState error={error} onRetry={load} />;

  const confirmedJobs = jobs.filter((job) => job.location_match_status !== "uncertain");
  const locationReviewJobs = jobs.filter((job) => job.location_match_status === "uncertain");
  const targetCountryCodes = (settings?.search_profile?.locations ?? []).map(
    (location) => location.country_code,
  );
  const grouping = { targetCountryCodes };
  const filtered = filterJobsByMode(confirmedJobs, filter, grouping);
  const modeCounts = computeModeCounts(confirmedJobs, grouping);
  const labels = localizedTabLabels(settings?.search_profile?.locations ?? [], t);

  return (
    <div className="px-8 py-7">
      <div className="mb-6 flex items-start justify-between">
        <div>
          <h1 className="m-0 mb-1 text-[22px] font-bold text-ink">{t("dashboard.title")}</h1>
          <div className="text-[13px] text-dim">
            {t(
              confirmedJobs.length === 1
                ? "dashboard.confirmedMatch.one"
                : "dashboard.confirmedMatch.other",
              { count: confirmedJobs.length },
            )}{" "}
            ·{" "}
            <span className={fromCache ? "text-success" : "text-accent-soft"}>
              {fromCache ? t("dashboard.fromCache") : t("dashboard.freshlyFiltered")}
            </span>
            {pipelineLog && (
              <span className="ml-2 text-faint">
                {t("dashboard.pipelineLog", {
                  total: pipelineLog.total_fetched,
                  after: pipelineLog.after_gemini_filter,
                })}
              </span>
            )}
          </div>
        </div>

        <button
          onClick={rebuild}
          className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-[13px] text-accent-soft cursor-pointer"
        >
          {t("dashboard.rebuild")}
        </button>
      </div>

      <FilterTabs
        filter={filter}
        counts={modeCounts}
        totalJobs={confirmedJobs.length}
        labels={labels}
        onChange={setFilter}
      />

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-panel p-12 text-center">
          <div className="mb-3 text-3xl">🔍</div>
          <p className="m-0 text-[15px] text-dim">
            {confirmedJobs.length === 0
              ? t("dashboard.empty.noMatches")
              : t("dashboard.empty.noPipelineJobs")}
          </p>
        </div>
      ) : (
        <div>
          {filtered.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              isTracked={trackedIds.has(job.id)}
              onStrategy={(j) => setStrategyJob(j)}
              onTrack={(j) => setTrackerJob(j)}
              settings={settings ?? undefined}
            />
          ))}
        </div>
      )}

      {locationReviewJobs.length > 0 && (
        <section className="mt-8 border-t border-line pt-6">
          <button
            onClick={() => setShowLocationReview((visible) => !visible)}
            className="cursor-pointer bg-transparent p-0 text-left text-[14px] font-semibold text-warning"
          >
            {t(
              showLocationReview
                ? "dashboard.locationReview.expanded"
                : "dashboard.locationReview.collapsed",
              { count: locationReviewJobs.length },
            )}
          </button>
          <p className="mt-1 text-[12px] text-dim">{t("dashboard.locationReview.description")}</p>
          {showLocationReview &&
            locationReviewJobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                isTracked={trackedIds.has(job.id)}
                onStrategy={(j) => setStrategyJob(j)}
                onTrack={(j) => setTrackerJob(j)}
                settings={settings ?? undefined}
              />
            ))}
        </section>
      )}

      <StrategyModal job={strategyJob} onClose={() => setStrategyJob(null)} />
      <TrackerModal
        job={trackerJob}
        onClose={() => setTrackerJob(null)}
        onSaved={() => {
          if (trackerJob) markTracked(trackerJob.id);
        }}
      />
    </div>
  );
}
