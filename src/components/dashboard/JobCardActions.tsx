"use client";

import type { ScoredJob } from "@/lib/types";

const BTN_CLASS = "cursor-pointer rounded-md border-0 px-3.5 py-1.5 text-[13px] font-medium";

interface Props {
  job: ScoredJob;
  expanded: boolean;
  onToggleExpanded: () => void;
  onTrack?: (job: ScoredJob) => void;
  onStrategy?: (job: ScoredJob) => void;
  isTracked?: boolean;
}

export default function JobCardActions({
  job,
  expanded,
  onToggleExpanded,
  onTrack,
  onStrategy,
  isTracked,
}: Props) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button onClick={onToggleExpanded} className={`${BTN_CLASS} bg-panel-2 text-muted`}>
        {expanded ? "Less" : "Details"}
      </button>

      {onStrategy && (
        <button
          onClick={() => onStrategy(job)}
          className={`${BTN_CLASS} bg-panel-2 text-accent-soft`}
        >
          ✨ Strategy
        </button>
      )}

      {onTrack && (
        <button
          onClick={() => onTrack(job)}
          className={`${BTN_CLASS} ${isTracked ? "bg-accent/10 text-accent" : "bg-panel-2 text-muted"}`}
        >
          {isTracked ? "✓ Tracked" : "+ Track"}
        </button>
      )}

      <a
        href={job.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`${BTN_CLASS} bg-accent text-ink-strong no-underline`}
      >
        Apply →
      </a>
    </div>
  );
}
