"use client";

import { getDisplaySeniorityBadge } from "@/lib/scoring";
import { countryFlagFromCode } from "@/lib/constants";
import type { ScoredJob, ResolvedSettings } from "@/lib/types";

interface Props {
  job: ScoredJob;
  settings?: ResolvedSettings;
}

function AiReviewBadge({ job }: { job: ScoredJob }) {
  if (job.gemini_quota_exhausted) {
    return (
      <span
        title="Gemini's quota was exhausted, so this job is shown by default rather than filtered out."
        className="rounded-full bg-warning/10 px-2 py-0.5 text-[11px] text-warning"
      >
        ⚠ Gemini quota exhausted
      </span>
    );
  }
  if (job.gemini_reviewed) return null;
  return (
    <span
      title="Gemini didn't return a decision for this job, so it's shown by default rather than filtered out."
      className="rounded-full bg-warning/10 px-2 py-0.5 text-[11px] text-warning"
    >
      ⚠ Not AI-reviewed
    </span>
  );
}

export default function JobBadges({ job, settings }: Props) {
  const seniorityBadge = settings ? getDisplaySeniorityBadge(job, settings) : null;

  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5">
      {job.source_country_code && (
        <span
          title="Employer's source country — the catalog country of the company this posting came from"
          className="rounded-full bg-canvas px-2 py-0.5 text-[11px] text-accent-soft"
        >
          HQ {countryFlagFromCode(job.source_country_code) ?? job.source_country_code}
        </span>
      )}

      {job.visa_sponsorship && (
        <span className="rounded-full bg-canvas px-2 py-0.5 text-[11px] text-accent-soft">
          Visa sponsorship
        </span>
      )}

      {seniorityBadge && (
        <span className="rounded-full bg-canvas px-2 py-0.5 text-[11px] text-info">
          {seniorityBadge}
        </span>
      )}

      <AiReviewBadge job={job} />

      {job.matched_skills.slice(0, 5).map((s) => (
        <span key={s} className="rounded-full bg-canvas px-2 py-0.5 text-[11px] text-dim">
          {s}
        </span>
      ))}
      {job.matched_skills.length > 5 && (
        <span className="px-2 py-0.5 text-[11px] text-faint">+{job.matched_skills.length - 5}</span>
      )}

      {job.bonus_skills.slice(0, 4).map((s) => (
        <span
          key={s}
          title="Bonus skill — not part of your scoring, just nice to know it's there"
          className="rounded-full bg-warning/10 px-2 py-0.5 text-[11px] text-warning"
        >
          +{s}
        </span>
      ))}
    </div>
  );
}
