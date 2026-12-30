"use client";

import { useState, useEffect, useCallback } from "react";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import type { TrackerEntry, TrackerStatus } from "@/lib/types";
import type { MessageKey } from "@/lib/i18n";
import { useI18n } from "@/components/i18n/LocaleProvider";

const STATUS_META: Record<TrackerStatus, { labelKey: MessageKey; color: string }> = {
  saved: { labelKey: "tracker.status.saved", color: "var(--text-dim)" },
  applied: { labelKey: "tracker.status.applied", color: "var(--accent)" },
  interviewing: { labelKey: "tracker.status.interviewing", color: "var(--amber)" },
  offer: { labelKey: "tracker.status.offer", color: "var(--green)" },
  rejected: { labelKey: "tracker.status.rejected", color: "var(--danger)" },
  ghosted: { labelKey: "tracker.status.ghosted", color: "var(--text-faint)" },
};

const STATUS_CLASSES: Record<TrackerStatus, string> = {
  saved: "border-line-strong bg-line text-ink",
  applied: "border-accent bg-accent/15 text-accent-ink",
  interviewing: "border-warning bg-warning/15 text-warning",
  offer: "border-success bg-success/15 text-success",
  rejected: "border-danger bg-danger/15 text-danger",
  ghosted: "border-faint bg-panel-2 text-faint",
};

export default function TrackerPage() {
  const { t } = useI18n();
  const [entries, setEntries] = useState<TrackerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/tracker");
      const data = await res.json();
      if (data.ok) setEntries(data.data);
      else setError(data.error);
    } catch {
      setError("tracker.loadError");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function updateStatus(id: string, status: TrackerStatus) {
    await fetch(`/api/tracker/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setEntries((prev) =>
      prev.map((e) =>
        e.id === id ? { ...e, status, last_status_change: new Date().toISOString() } : e,
      ),
    );
  }

  async function deleteEntry(id: string) {
    if (!confirm(t("common.confirmRemoveTracker"))) return;
    await fetch(`/api/tracker/${id}`, { method: "DELETE" });
    setEntries((prev) => prev.filter((e) => e.id !== id));
  }

  const statusCounts = entries.reduce(
    (acc, e) => ({ ...acc, [e.status]: (acc[e.status] ?? 0) + 1 }),
    {} as Record<string, number>,
  );
  const pieData = Object.entries(statusCounts).map(([k, v]) => {
    const meta = STATUS_META[k as TrackerStatus];
    return {
      name: meta ? t(meta.labelKey) : k,
      value: v,
      color: meta?.color ?? "var(--text-dim)",
    };
  });

  if (loading) return <LoadingState />;
  if (error) {
    return <ErrorState message={error === "tracker.loadError" ? t("tracker.loadError") : error} />;
  }

  return (
    <div className="p-8">
      <h1 className="m-0 mb-2 text-[22px] font-bold text-ink">{t("tracker.title")}</h1>
      <p className="m-0 mb-7 text-sm text-dim">
        {t(entries.length === 1 ? "tracker.trackedCount.one" : "tracker.trackedCount.other", {
          count: entries.length,
        })}
      </p>

      {entries.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          {entries.length >= 2 && (
            <div className="mb-7 rounded-xl border border-line bg-panel p-5">
              <h2 className="m-0 mb-4 text-sm font-semibold text-muted">
                {t("tracker.statusBreakdown")}
              </h2>
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    cx="50%"
                    cy="50%"
                    outerRadius={80}
                    label={({ name, value }) => `${name}: ${value}`}
                  >
                    {pieData.map((entry, i) => (
                      <Cell key={i} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="grid gap-2.5">
            {entries.map((entry) => (
              <TrackerCard
                key={entry.id}
                entry={entry}
                onStatusChange={(s) => updateStatus(entry.id, s)}
                onDelete={() => deleteEntry(entry.id)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function TrackerCard({
  entry,
  onStatusChange,
  onDelete,
}: {
  entry: TrackerEntry;
  onStatusChange: (s: TrackerStatus) => void;
  onDelete: () => void;
}) {
  const { t, locale } = useI18n();
  const snap = entry.job_snapshot;

  return (
    <div className="grid grid-cols-[1fr_auto] items-start gap-3 rounded-[10px] border border-line bg-panel px-4.5 py-3.5">
      <div>
        <a
          href={snap.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-semibold text-ink no-underline"
        >
          {snap.title}
        </a>
        <div className="mt-0.5 text-xs text-dim">
          {snap.company} · {snap.country_flag} {snap.location} ·{" "}
          {t("tracker.score", { score: snap.total_score })}
        </div>
        {entry.notes && <div className="mt-1.5 text-xs italic text-muted">{entry.notes}</div>}
        {entry.applied_at && (
          <div className="mt-1 text-[11px] text-faint">
            {t("tracker.appliedOn", {
              date: new Date(entry.applied_at).toLocaleDateString(locale),
            })}
          </div>
        )}
      </div>

      <div className="flex flex-col items-end gap-2">
        <select
          value={entry.status}
          onChange={(e) => onStatusChange(e.target.value as TrackerStatus)}
          aria-label={t("tracker.updateStatusAria", { title: snap.title })}
          className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${STATUS_CLASSES[entry.status]}`}
        >
          {Object.entries(STATUS_META).map(([k, v]) => (
            <option key={k} value={k}>
              {t(v.labelKey)}
            </option>
          ))}
        </select>

        <button
          onClick={onDelete}
          aria-label={t("tracker.removeAria", { title: snap.title })}
          className="border-none bg-transparent p-0 text-xs text-faint cursor-pointer"
        >
          {t("common.remove")}
        </button>
      </div>
    </div>
  );
}

function LoadingState() {
  const { t } = useI18n();
  return <div className="p-8 text-center text-dim">{t("tracker.loading")}</div>;
}

function ErrorState({ message }: { message: string }) {
  const { t } = useI18n();
  return <div className="p-8 text-center text-danger">{t("tracker.error", { message })}</div>;
}

function EmptyState() {
  const { t } = useI18n();
  return (
    <div className="rounded-xl border border-dashed border-line bg-panel p-12 text-center">
      <div className="mb-3 text-3xl">📋</div>
      <p className="m-0 text-[15px] text-dim">{t("tracker.empty.title")}</p>
      <p className="mt-2 text-[13px] text-faint">{t("tracker.empty.description")}</p>
    </div>
  );
}
