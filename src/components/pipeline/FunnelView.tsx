"use client";

import type { PipelineLog } from "@/lib/types";

interface Props {
  log: PipelineLog | null;
  loading?: boolean;
}

type PipelineCounts = Omit<PipelineLog, "cached_at">;

interface Stage {
  key: keyof PipelineCounts;
  label: string;
  filterLabel: string;
  color: string;
}

const STAGES: Stage[] = [
  {
    key: "total_fetched",
    label: "Fetched",
    filterLabel: "Raw jobs from your enabled source pipelines before profile filtering",
    color: "var(--funnel-1)",
  },
  {
    key: "after_date_filter",
    label: "Date filter",
    filterLabel: "Removed jobs older than your configured age limit",
    color: "var(--funnel-2)",
  },
  {
    key: "after_workplace_filter",
    label: "Workplace",
    filterLabel:
      "Removed because the stated on-site, hybrid, or remote arrangement does not match your settings. Unknown arrangements stay visible for review.",
    color: "var(--funnel-3)",
  },
  {
    key: "after_employment_filter",
    label: "Job type",
    filterLabel:
      "Removed because the stated full-time, part-time, Werkstudent, contract, or other job type does not match your settings. Missing types stay visible for review.",
    color: "var(--funnel-4)",
  },
  {
    key: "after_source_country_filter",
    label: "Source country",
    filterLabel:
      "Removed because the employer's source country is on your exclusion list. This is the employer's country, not the job location; sources without a known country stay visible for review.",
    color: "var(--funnel-5)",
  },
  {
    key: "after_location_filter",
    label: "Location",
    filterLabel:
      "Removed because the stated country or city does not match your profile. Unknown locations stay visible for review.",
    color: "var(--funnel-6)",
  },
  {
    key: "after_settings_filter",
    label: "Skills & criteria",
    filterLabel:
      "Removed by the exact skills, required and excluded keywords, seniority, and global-mode checks.",
    color: "var(--funnel-7)",
  },
  {
    key: "after_gemini_filter",
    label: "Your Gemini filter",
    filterLabel: "Jobs passing your personal AI filter prompt",
    color: "var(--funnel-8)",
  },
  {
    key: "after_scoring",
    label: "Scoring",
    filterLabel: "Final matches after scoring (jobs scoring 0 are dropped)",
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
  if (loading) {
    return <div className="p-12 text-center text-dim">Loading pipeline data...</div>;
  }

  if (!log) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-panel p-12 text-center">
        <div className="mb-3 text-3xl">ðŸ”­</div>
        <p className="m-0 text-[15px] text-dim">No pipeline data yet</p>
        <p className="mt-2 text-[13px] text-faint">Open your dashboard to trigger a cache build</p>
      </div>
    );
  }

  const counts = getCounts(log);
  const total = counts.total_fetched || 1;

  return (
    <div className="p-8">
      <h1 className="m-0 mb-2 text-[22px] font-bold text-ink">Pipeline View</h1>
      <p className="m-0 mb-8 text-sm text-dim">
        Last built: {new Date(log.cached_at).toLocaleString()}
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
                  <div className="text-xl text-faint">â†’</div>
                  {dropped > 0 && (
                    <div className="max-w-[60px] text-center text-[10px] leading-tight text-danger">
                      âˆ’{dropped}
                    </div>
                  )}
                </div>
              )}

              <div
                title={stage.filterLabel}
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
                    {count.toLocaleString()}
                  </span>
                </div>

                <div className="mt-2.5 text-center text-xs font-medium text-muted">
                  {stage.label}
                </div>

                <div className="mt-0.5 text-[10px] text-faint">
                  {Math.round((count / total) * 100)}% of total
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-8 overflow-hidden rounded-xl border border-line bg-panel">
        <div className="border-b border-line px-5 py-3.5 text-[13px] font-semibold text-dim">
          What was filtered at each stage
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
              <span className="flex-1 text-muted">{stage.label}</span>
              <span className={`font-semibold ${diff > 0 ? "text-danger" : "text-dim"}`}>
                {diff > 0 ? `âˆ’${diff}` : "none"} removed
              </span>
            </div>
          );
        })}
      </div>

      <p className="mt-4 text-xs text-faint">
        Unknown workplace arrangement, employment type, or location is retained for review rather
        than counted as a hard mismatch. Hover any circle for a description, then adjust the setting
        named by the stage if you want to widen your feed.
      </p>
    </div>
  );
}
