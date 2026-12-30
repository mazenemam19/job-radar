"use client";

import type { PipelineLog } from "@/lib/types";
import type { MessageKey } from "@/lib/i18n";
import { useI18n } from "@/components/i18n/LocaleProvider";

interface Props {
  log: PipelineLog | null;
  loading?: boolean;
}

type PipelineCounts = Omit<PipelineLog, "cached_at">;

interface Stage {
  key: keyof PipelineCounts;
  labelKey: MessageKey;
  filterKey: MessageKey;
  color: string;
}

const STAGES: Stage[] = [
  {
    key: "total_fetched",
    labelKey: "pipeline.stage.fetched.label",
    filterKey: "pipeline.stage.fetched.filter",
    color: "var(--funnel-1)",
  },
  {
    key: "after_date_filter",
    labelKey: "pipeline.stage.dateFilter.label",
    filterKey: "pipeline.stage.dateFilter.filter",
    color: "var(--funnel-2)",
  },
  {
    key: "after_workplace_filter",
    labelKey: "pipeline.stage.workplace.label",
    filterKey: "pipeline.stage.workplace.filter",
    color: "var(--funnel-3)",
  },
  {
    key: "after_employment_filter",
    labelKey: "pipeline.stage.jobType.label",
    filterKey: "pipeline.stage.jobType.filter",
    color: "var(--funnel-4)",
  },
  {
    key: "after_source_country_filter",
    labelKey: "pipeline.stage.sourceCountry.label",
    filterKey: "pipeline.stage.sourceCountry.filter",
    color: "var(--funnel-5)",
  },
  {
    key: "after_location_filter",
    labelKey: "pipeline.stage.location.label",
    filterKey: "pipeline.stage.location.filter",
    color: "var(--funnel-6)",
  },
  {
    key: "after_settings_filter",
    labelKey: "pipeline.stage.skills.label",
    filterKey: "pipeline.stage.skills.filter",
    color: "var(--funnel-7)",
  },
  {
    key: "after_gemini_filter",
    labelKey: "pipeline.stage.gemini.label",
    filterKey: "pipeline.stage.gemini.filter",
    color: "var(--funnel-8)",
  },
  {
    key: "after_scoring",
    labelKey: "pipeline.stage.scoring.label",
    filterKey: "pipeline.stage.scoring.filter",
    color: "var(--funnel-9)",
  },
];

function getCounts(log: PipelineLog): PipelineCounts {
  const cachedLog = log as Partial<PipelineLog>;
  const count = (key: keyof PipelineCounts, fallback: number): number => {
    const value = cachedLog[key];
    return typeof value === "number" && value >= 0 ? value : fallback;
  };

  const total = count("total_fetched", 0);
  const afterDate = count("after_date_filter", total);
  const afterWorkplace = count("after_workplace_filter", afterDate);
  const afterEmployment = count("after_employment_filter", afterWorkplace);
  const afterSourceCountry = count("after_source_country_filter", afterEmployment);
  const afterLocation = count("after_location_filter", afterSourceCountry);

  return {
    total_fetched: total,
    after_date_filter: afterDate,
    after_workplace_filter: afterWorkplace,
    after_employment_filter: afterEmployment,
    after_source_country_filter: afterSourceCountry,
    after_location_filter: afterLocation,
    after_settings_filter: count("after_settings_filter", afterLocation),
    after_gemini_filter: count("after_gemini_filter", afterLocation),
    after_scoring: count("after_scoring", afterLocation),
  };
}

export default function FunnelView({ log, loading }: Props) {
  const { t, locale } = useI18n();

  if (loading) {
    return <div className="p-12 text-center text-dim">{t("pipeline.loading")}</div>;
  }

  if (!log) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-panel p-12 text-center">
        <div className="mb-3 text-3xl">🔭</div>
        <p className="m-0 text-[15px] text-dim">{t("pipeline.empty.title")}</p>
        <p className="mt-2 text-[13px] text-faint">{t("pipeline.empty.description")}</p>
      </div>
    );
  }

  const counts = getCounts(log);
  const total = counts.total_fetched || 1;

  return (
    <div className="p-8">
      <h1 className="m-0 mb-2 text-[22px] font-bold text-ink">{t("pipeline.title")}</h1>
      <p className="m-0 mb-8 text-sm text-dim">
        {t("pipeline.lastBuilt", { date: new Date(log.cached_at).toLocaleString(locale) })}
      </p>

      <div className="flex items-center gap-0 overflow-x-auto pb-4">
        {STAGES.map((stage, i) => {
          const count = counts[stage.key];
          const widthPct = Math.max(12, (count / total) * 100);
          const dropped = i > 0 ? counts[STAGES[i - 1].key] - count : 0;
          const circleSize = `${Math.min(100, Math.max(56, widthPct * 0.8))}px`;

          return (
            <div key={stage.key} className="flex shrink-0 items-center">
              {i > 0 && (
                <div className="flex flex-col items-center px-2">
                  <div className="text-xl text-faint">→</div>
                  {dropped > 0 && (
                    <div className="max-w-[60px] text-center text-[10px] leading-tight text-danger">
                      −{dropped}
                    </div>
                  )}
                </div>
              )}

              <div
                title={t(stage.filterKey)}
                className="flex min-w-[100px] flex-col items-center rounded-xl border bg-panel px-3 py-5 cursor-help"
                style={{ borderColor: `color-mix(in srgb, ${stage.color} 25%, transparent)` }}
              >
                <div
                  className="flex items-center justify-center rounded-full border-2 transition-all duration-300 ease-in-out"
                  style={{
                    width: circleSize,
                    height: circleSize,
                    background: `color-mix(in srgb, ${stage.color} 8%, transparent)`,
                    borderColor: stage.color,
                  }}
                >
                  <span className="text-lg font-bold" style={{ color: stage.color }}>
                    {count.toLocaleString(locale)}
                  </span>
                </div>

                <div className="mt-2.5 text-center text-xs font-medium text-muted">
                  {t(stage.labelKey)}
                </div>

                <div className="mt-0.5 text-[10px] text-faint">
                  {t("pipeline.stage.percentOfTotal", {
                    percent: Math.round((count / total) * 100),
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-8 overflow-hidden rounded-xl border border-line bg-panel">
        <div className="border-b border-line px-5 py-3.5 text-[13px] font-semibold text-dim">
          {t("pipeline.filteredHeading")}
        </div>
        {STAGES.slice(1).map((stage, i) => {
          const before = counts[STAGES[i].key];
          const after = counts[stage.key];
          const diff = before - after;

          return (
            <div
              key={stage.key}
              className="flex items-center border-b border-line px-5 py-3 text-[13px]"
            >
              <span className="flex-1 text-muted">{t(stage.labelKey)}</span>
              <span className={`font-semibold ${diff > 0 ? "text-danger" : "text-dim"}`}>
                {diff > 0 ? t("pipeline.removedCount", { count: diff }) : t("pipeline.removedNone")}
              </span>
            </div>
          );
        })}
      </div>

      <p className="mt-4 text-xs text-faint">{t("pipeline.footnote")}</p>
    </div>
  );
}
