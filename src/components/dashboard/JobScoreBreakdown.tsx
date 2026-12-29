"use client";

import ScoreBar from "./ScoreBar";
import type { ScoredJob } from "@/lib/types";

interface Props {
  job: ScoredJob;
  liveRecencyScore: number;
}

export default function JobScoreBreakdown({ job, liveRecencyScore }: Props) {
  return (
    <div className="mt-3 rounded-lg bg-canvas p-3">
      <div className="mb-1.5">
        <div className="mb-[3px] text-[11px] text-dim">Skill match</div>
        <ScoreBar value={job.skill_match_score} color="var(--accent)" />
      </div>
      <div className="mb-1.5">
        <div className="mb-[3px] text-[11px] text-dim">Recency (live)</div>
        <ScoreBar value={liveRecencyScore} color="var(--green)" />
      </div>
      <div>
        <div className="mb-[3px] text-[11px] text-dim">Relocation</div>
        <ScoreBar value={job.relocation_bonus} color="var(--amber)" />
      </div>
      {job.gemini_reason && (
        <div className="mt-2.5 text-xs italic text-faint">Gemini: {job.gemini_reason}</div>
      )}
    </div>
  );
}
