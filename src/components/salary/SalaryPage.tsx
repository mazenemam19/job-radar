"use client";

import { useState, useEffect, useCallback } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import type { SalaryAggregate, Pipeline } from "@/lib/types";
import { SalarySubmissionForm } from "./SalarySubmissionForm";

const PIPELINES: Pipeline[] = ["local", "global"];

export default function SalaryPage() {
  const [aggregates, setAggregates] = useState<SalaryAggregate[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [filterPipeline, setFilterPipeline] = useState<string>("");
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [skippedUnconvertedCount, setSkippedUnconvertedCount] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = filterPipeline ? `/api/salary?pipeline=${filterPipeline}` : "/api/salary";
      const res = await fetch(url);
      const data = await res.json();
      if (data.ok) {
        setAggregates(data.data);
        setSkippedUnconvertedCount(data.meta?.skipped_unconverted_count ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [filterPipeline]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="p-8">
      <div className="mb-7 flex items-start justify-between">
        <div>
          <h1 className="mb-2 text-[22px] font-bold text-ink">Salary Reports</h1>
          <p className="m-0 text-sm text-dim">
            Anonymised community salary data, normalized to USD. Only shown when 2+ reports exist
            for a band.
          </p>
        </div>
        <button
          onClick={() => setShowForm((p) => !p)}
          className="cursor-pointer rounded-lg border-0 bg-accent px-[18px] py-2.5 text-sm font-semibold text-white"
        >
          {showForm ? "Cancel" : "+ Submit yours"}
        </button>
      </div>

      {successMsg && (
        <div className="mb-5 rounded-lg border border-success/40 bg-success/10 px-4 py-3 text-[13px] text-success">
          {successMsg}
        </div>
      )}

      {showForm && (
        <SalarySubmissionForm
          onSubmitted={() => {
            setSuccessMsg("Report submitted — thank you!");
            setShowForm(false);
            load();
          }}
        />
      )}

      <div className="mb-5 flex gap-2">
        {["", ...PIPELINES].map((p) => (
          <button
            key={p}
            onClick={() => setFilterPipeline(p)}
            className={`cursor-pointer rounded-full border px-4 py-1.5 text-[13px] ${
              filterPipeline === p
                ? "border-accent bg-accent text-ink-strong"
                : "border-line text-muted"
            }`}
          >
            {p === "" ? "All" : p.charAt(0).toUpperCase() + p.slice(1)}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="p-8 text-center text-dim">Loading salary data...</div>
      ) : aggregates.length === 0 ? (
        <EmptyState />
      ) : (
        <SalaryChart data={aggregates} />
      )}

      {skippedUnconvertedCount > 0 && (
        <p className="mt-4 text-xs text-dim">
          {skippedUnconvertedCount} legacy report{skippedUnconvertedCount === 1 ? "" : "s"} without
          a verifiable USD conversion {skippedUnconvertedCount === 1 ? "is" : "are"} excluded from
          the combined chart.
        </p>
      )}
    </div>
  );
}

function SalaryChart({ data }: { data: SalaryAggregate[] }) {
  const chartData = data.slice(0, 20).map((d) => ({
    name: `${d.role_title.slice(0, 20)} (${d.years_experience}yr+)`,
    min: d.min,
    median: d.median,
    max: d.max,
    count: d.count,
  }));

  return (
    <div className="rounded-xl border border-line bg-panel p-6">
      <h2 className="mb-5 text-[15px] text-muted">Monthly USD ranges by role & experience</h2>
      <ResponsiveContainer width="100%" height={340}>
        <BarChart data={chartData} margin={{ top: 5, right: 20, left: 20, bottom: 80 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis
            dataKey="name"
            tick={{ fill: "var(--text-dim)", fontSize: 11 }}
            angle={-35}
            textAnchor="end"
            interval={0}
          />
          <YAxis
            tick={{ fill: "var(--text-dim)", fontSize: 11 }}
            tickFormatter={(value) => `$${value.toLocaleString()}`}
          />
          <Tooltip
            contentStyle={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              fontSize: 12,
            }}
            formatter={(value, name) => [`$${(value as number).toLocaleString()}`, name]}
          />
          <Bar dataKey="min" name="Min" fill="var(--text-faint)" radius={[2, 2, 0, 0]} />
          <Bar dataKey="median" name="Median" fill="var(--accent)" radius={[2, 2, 0, 0]} />
          <Bar dataKey="max" name="Max" fill="var(--accent-h)" radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>

      <div className="mt-4 flex flex-wrap gap-2.5">
        {data.slice(0, 20).map((d, i) => (
          <div key={i} className="text-[11px] text-dim">
            <strong className="text-muted">{d.role_title}</strong> ({d.years_experience}yr+): USD $
            {d.min.toLocaleString()}–${d.max.toLocaleString()}/mo · {d.count} report
            {d.count !== 1 ? "s" : ""}
            {" · "}
            {formatReportRange(d.earliest_reported_at, d.latest_reported_at)}
          </div>
        ))}
      </div>
    </div>
  );
}

function formatReportRange(earliest: string, latest: string): string {
  const format = (value: string) =>
    new Intl.DateTimeFormat("en", { month: "short", year: "numeric", timeZone: "UTC" }).format(
      new Date(value),
    );
  const first = format(earliest);
  const last = format(latest);
  return first === last ? `Reported ${last}` : `Reports ${first}–${last}`;
}

function EmptyState() {
  return (
    <div className="rounded-xl border border-dashed border-line bg-panel p-12 text-center">
      <div className="mb-3 text-[32px]">💼</div>
      <p className="m-0 text-[15px] text-dim">No salary data yet</p>
      <p className="mt-2 text-[13px] text-faint">
        Be the first to contribute — it helps everyone get compensated fairly
      </p>
    </div>
  );
}
