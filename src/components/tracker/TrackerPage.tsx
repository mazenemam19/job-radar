"use client";

import { useState, useEffect } from "react";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import type { TrackerEntry, TrackerStatus } from "@/lib/types";

const STATUS_META: Record<TrackerStatus, { label: string; color: string }> = {
  saved: { label: "Saved", color: "var(--text-dim)" },
  applied: { label: "Applied", color: "var(--accent)" },
  interviewing: { label: "Interviewing", color: "var(--amber)" },
  offer: { label: "Offer", color: "var(--green)" },
  rejected: { label: "Rejected", color: "var(--danger)" },
  ghosted: { label: "Ghosted", color: "var(--text-faint)" },
};

const STATUS_CLASSES: Record<TrackerStatus, string> = {
  saved: "border-line-strong bg-panel-2 text-muted",
  applied: "border-accent bg-accent/15 text-accent",
  interviewing: "border-warning bg-warning/15 text-warning",
  offer: "border-success bg-success/15 text-success",
  rejected: "border-danger bg-danger/15 text-danger",
  ghosted: "border-faint bg-panel-2 text-faint",
};

export default function TrackerPage() {
  const [entries, setEntries] = useState<TrackerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/tracker");
      const data = await res.json();
      if (data.ok) setEntries(data.data);
      else setError(data.error);
    } catch {
      setError("Failed to load tracker");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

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
    if (!confirm("Remove from tracker?")) return;
    await fetch(`/api/tracker/${id}`, { method: "DELETE" });
    setEntries((prev) => prev.filter((e) => e.id !== id));
  }

  const statusCounts = entries.reduce(
    (acc, e) => ({ ...acc, [e.status]: (acc[e.status] ?? 0) + 1 }),
    {} as Record<string, number>,
  );
  const pieData = Object.entries(statusCounts).map(([k, v]) => ({
    name: STATUS_META[k as TrackerStatus]?.label ?? k,
    value: v,
    color: STATUS_META[k as TrackerStatus]?.color ?? "var(--text-dim)",
  }));

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} />;

  return (
    <div className="p-8">
      <h1 className="m-0 mb-2 text-[22px] font-bold text-ink">Application Tracker</h1>
      <p className="m-0 mb-7 text-sm text-dim">
        {entries.length} job{entries.length !== 1 ? "s" : ""} tracked
      </p>

      {entries.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          {entries.length >= 2 && (
            <div className="mb-7 rounded-xl border border-line bg-panel p-5">
              <h2 className="m-0 mb-4 text-sm font-semibold text-muted">Status breakdown</h2>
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
          {snap.company} · {snap.country_flag} {snap.location} · Score: {snap.total_score}%
        </div>
        {entry.notes && <div className="mt-1.5 text-xs italic text-muted">{entry.notes}</div>}
        {entry.applied_at && (
          <div className="mt-1 text-[11px] text-faint">
            Applied {new Date(entry.applied_at).toLocaleDateString()}
          </div>
        )}
      </div>

      <div className="flex flex-col items-end gap-2">
        <select
          value={entry.status}
          onChange={(e) => onStatusChange(e.target.value as TrackerStatus)}
          aria-label={`Update status for ${snap.title}`}
          className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${STATUS_CLASSES[entry.status]}`}
        >
          {Object.entries(STATUS_META).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>

        <button
          onClick={onDelete}
          aria-label={`Remove ${snap.title} from tracker`}
          className="border-none bg-transparent p-0 text-xs text-faint cursor-pointer"
        >
          Remove
        </button>
      </div>
    </div>
  );
}

function LoadingState() {
  return <div className="p-8 text-center text-dim">Loading tracker...</div>;
}

function ErrorState({ message }: { message: string }) {
  return <div className="p-8 text-center text-danger">Error: {message}</div>;
}

function EmptyState() {
  return (
    <div className="rounded-xl border border-dashed border-line bg-panel p-12 text-center">
      <div className="mb-3 text-3xl">📋</div>
      <p className="m-0 text-[15px] text-dim">No tracked jobs yet</p>
      <p className="mt-2 text-[13px] text-faint">
        Hit &quot;Track&quot; on any job card to start tracking applications
      </p>
    </div>
  );
}
