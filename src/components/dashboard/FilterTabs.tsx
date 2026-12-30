"use client";

import type { FilterMode } from "@/lib/types";
import { useI18n } from "@/components/i18n/LocaleProvider";

const TABS: { mode: FilterMode; activeClass: string }[] = [
  { mode: "all", activeClass: "border-ink bg-panel-2 font-semibold text-ink" },
  { mode: "local", activeClass: "border-success bg-success/10 font-semibold text-success" },
  { mode: "global", activeClass: "border-warning bg-warning/10 font-semibold text-warning" },
];

interface FilterTabsProps {
  filter: FilterMode;
  counts: Record<string, number>;
  totalJobs: number;
  labels: { local: string; global: string };
  onChange: (mode: FilterMode) => void;
}

export default function FilterTabs({
  filter,
  counts,
  totalJobs,
  labels,
  onChange,
}: FilterTabsProps) {
  const { t } = useI18n();
  const LABELS: Record<FilterMode, (count: number) => string> = {
    all: (count) => t("dashboard.tab.all", { count }),
    local: (count) => `${labels.local} (${count})`,
    global: (count) => `${labels.global} (${count})`,
  };

  return (
    <div className="mb-5 flex gap-2" role="tablist" aria-label={t("dashboard.filterAria")}>
      {TABS.map(({ mode, activeClass }) => {
        const active = filter === mode;
        const count = mode === "all" ? totalJobs : (counts[mode] ?? 0);
        return (
          <button
            key={mode}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(mode)}
            className={`cursor-pointer rounded-full border px-4 py-1.5 text-[13px] ${
              active ? activeClass : "border-line text-dim"
            }`}
          >
            {LABELS[mode](count)}
          </button>
        );
      })}
    </div>
  );
}
