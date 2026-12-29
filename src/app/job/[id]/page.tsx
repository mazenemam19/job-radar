"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import DOMPurify from "dompurify";
import { computeLiveDisplayScore } from "@/lib/scoring";
import { formatJobLocation, formatPostedLabel } from "@/lib/job-display";
import { MODE_COLORS } from "@/lib/constants";
import JobDetailBadges from "@/components/dashboard/JobDetailBadges";
import JobScoreBreakdown from "@/components/dashboard/JobScoreBreakdown";
import SearchProfileMatch from "@/components/dashboard/SearchProfileMatch";
import JobEligibilityEvidence from "@/components/dashboard/JobEligibilityEvidence";
import type { ScoredJob } from "@/lib/types";

const PAGE_SHELL_CLASS = "mx-auto min-h-screen max-w-[760px] bg-canvas px-6 py-8 font-sans";
const BACK_BTN_CLASS =
  "mb-5 rounded-md border border-line bg-transparent px-3.5 py-1.5 text-[13px] text-muted cursor-pointer";

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [job, setJob] = useState<ScoredJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const id = params?.id;

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }

    fetch(`/api/jobs/${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) {
          setJob(res.data);
        } else {
          setNotFound(true);
        }
        setLoading(false);
      })
      .catch(() => {
        setNotFound(true);
        setLoading(false);
      });
  }, [id]);

  if (loading) {
    return (
      <div className={PAGE_SHELL_CLASS}>
        <div className="p-10 text-dim">Loading…</div>
      </div>
    );
  }

  if (notFound || !job) {
    return (
      <div className={PAGE_SHELL_CLASS}>
        <button onClick={() => router.back()} className={BACK_BTN_CLASS}>
          ← Back
        </button>
        <div className="py-10 text-dim">
          Job not found — it may have aged out of your dashboard, or your settings changed since you
          last saw it.
        </div>
      </div>
    );
  }

  const { recencyScore: liveRecencyScore, totalScore: displayTotalScore } =
    computeLiveDisplayScore(job);

  const modeColor = MODE_COLORS[job.mode] ?? "var(--accent)";
  const postedLabel = formatPostedLabel(job);

  const cleanDescription = job.description
    ? DOMPurify.sanitize(job.description, {
        ALLOWED_TAGS: [
          "p",
          "br",
          "ul",
          "ol",
          "li",
          "strong",
          "em",
          "b",
          "i",
          "u",
          "h1",
          "h2",
          "h3",
          "h4",
          "a",
          "blockquote",
          "span",
          "div",
        ],
        ALLOWED_ATTR: ["href", "target", "rel"],
      })
    : "";

  return (
    <div className={PAGE_SHELL_CLASS}>
      <button onClick={() => router.back()} className={BACK_BTN_CLASS}>
        ← Back
      </button>

      <div
        className="mb-4 rounded-[10px] border border-line bg-panel px-7 py-6"
        style={{ borderLeft: `3px solid ${modeColor}` }}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="m-0 mb-1.5 text-[22px] font-bold text-ink">{job.title}</h1>
            <div className="text-sm text-muted">
              {job.company} · {formatJobLocation(job)} · {postedLabel}
            </div>
          </div>

          <div
            className="flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full"
            style={{
              background: `conic-gradient(${modeColor} ${displayTotalScore * 3.6}deg, var(--surface-2) 0deg)`,
            }}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-panel text-[15px] font-bold text-ink">
              {displayTotalScore}
            </div>
          </div>
        </div>

        <JobDetailBadges job={job} />
        <SearchProfileMatch job={job} />
        <JobEligibilityEvidence job={job} />

        <JobScoreBreakdown job={job} liveRecencyScore={liveRecencyScore} />

        <a
          href={job.url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4.5 inline-block rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-ink-strong no-underline"
        >
          Apply →
        </a>
      </div>

      {cleanDescription && (
        <div
          className="rounded-[10px] border border-line bg-panel px-7 py-6 text-sm leading-relaxed text-ink"
          dangerouslySetInnerHTML={{ __html: cleanDescription }}
        />
      )}
    </div>
  );
}
