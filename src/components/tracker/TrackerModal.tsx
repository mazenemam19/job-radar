"use client";

import { useState } from "react";
import type { ScoredJob, TrackerStatus, TrackerJobSnapshot } from "@/lib/types";
import type { MessageKey } from "@/lib/i18n";
import { useI18n } from "@/components/i18n/LocaleProvider";
import ModalShell from "@/components/ui/ModalShell";

interface Props {
  job: ScoredJob | null;
  onClose: () => void;
  onSaved: () => void;
}

const STATUSES: { value: TrackerStatus; labelKey: MessageKey; activeClass: string }[] = [
  {
    value: "saved",
    labelKey: "tracker.status.saved",
    activeClass: "border-line-strong bg-line text-ink",
  },
  {
    value: "applied",
    labelKey: "tracker.status.applied",
    activeClass: "border-accent bg-accent/15 text-accent-ink",
  },
  {
    value: "interviewing",
    labelKey: "tracker.status.interviewing",
    activeClass: "border-warning bg-warning/15 text-warning",
  },
  {
    value: "offer",
    labelKey: "tracker.status.offer",
    activeClass: "border-success bg-success/15 text-success",
  },
  {
    value: "rejected",
    labelKey: "tracker.status.rejected",
    activeClass: "border-danger bg-danger/15 text-danger",
  },
  {
    value: "ghosted",
    labelKey: "tracker.status.ghosted",
    activeClass: "border-faint bg-panel-2 text-faint",
  },
];

const LABEL_CLASS = "mb-1.5 block text-xs font-medium text-dim";
const INPUT_CLASS =
  "mb-4 w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink";
const BTN_CLASS = "cursor-pointer rounded-lg border-0 px-5 py-2.5 text-sm font-semibold";

export default function TrackerModal({ job, onClose, onSaved }: Props) {
  const { t } = useI18n();
  const [status, setStatus] = useState<TrackerStatus>("applied");
  const [notes, setNotes] = useState("");
  const [appliedAt, setAppliedAt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!job) return null;

  async function handleSave() {
    if (!job) return;
    setLoading(true);
    setError(null);

    const snapshot: TrackerJobSnapshot = {
      title: job.title,
      company: job.company,
      url: job.url,
      location: job.location,
      country: job.country,
      country_flag: job.country_flag,
      mode: job.mode,
      total_score: job.total_score,
      matched_skills: job.matched_skills,
      posted_at: job.posted_at,
    };

    try {
      const res = await fetch("/api/tracker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job_id: job.id,
          job_snapshot: snapshot,
          status,
          notes: notes.trim() || undefined,
          applied_at: appliedAt || undefined,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        onSaved();
        onClose();
      } else {
        setError(data.error);
      }
    } catch {
      setError(t("common.networkError"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <ModalShell
      titleId="tracker-modal-title"
      title={t("tracker.modal.title")}
      subtitle={`${job.title} · ${job.company}`}
      onClose={onClose}
    >
      <fieldset className="mb-4 border-0 p-0">
        <legend className="mb-1.5 text-xs font-medium text-dim">{t("tracker.modal.status")}</legend>
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <button
              key={s.value}
              onClick={() => setStatus(s.value)}
              className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-[13px] ${
                status === s.value ? s.activeClass : "border-line text-dim"
              }`}
            >
              {t(s.labelKey)}
            </button>
          ))}
        </div>
      </fieldset>

      {(status === "applied" || status === "interviewing" || status === "offer") && (
        <>
          <label htmlFor="tracker-applied-at" className={LABEL_CLASS}>
            {t("tracker.modal.appliedDate")}
          </label>
          <input
            id="tracker-applied-at"
            type="date"
            value={appliedAt}
            onChange={(e) => setAppliedAt(e.target.value)}
            className={INPUT_CLASS}
          />
        </>
      )}

      <label htmlFor="tracker-notes" className={LABEL_CLASS}>
        {t("tracker.modal.notes")}
      </label>
      <textarea
        id="tracker-notes"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder={t("tracker.modal.notesPlaceholder")}
        rows={3}
        className={`${INPUT_CLASS} resize-y`}
      />

      {error && <div className="mb-3 text-[13px] text-danger">{error}</div>}

      <div className="flex gap-2.5">
        <button onClick={onClose} className={`${BTN_CLASS} bg-panel-2 text-muted`}>
          {t("common.cancel")}
        </button>
        <button
          onClick={handleSave}
          disabled={loading}
          className={`${BTN_CLASS} flex-1 bg-accent text-white disabled:opacity-60`}
        >
          {loading ? t("common.saving") : t("tracker.modal.save")}
        </button>
      </div>
    </ModalShell>
  );
}
