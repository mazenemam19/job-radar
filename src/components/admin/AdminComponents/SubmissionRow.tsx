"use client";

import type { ATSSubmission } from "@/lib/types";
import { ActionBtn } from "./_shared";

function TestResultBadge({ result }: { result: NonNullable<ATSSubmission["test_result"]> }) {
  return (
    <div
      className={`mt-2 inline-block rounded-md border px-2.5 py-1.5 text-xs ${
        result.ok
          ? "border-success/40 bg-success/10 text-success"
          : "border-danger/40 bg-danger/10 text-danger"
      }`}
    >
      {result.ok ? `✅ Working — ${result.jobs_found} jobs found` : `❌ Failed — ${result.error}`}
    </div>
  );
}

function StatusBadge({ status }: { status: ATSSubmission["status"] }) {
  return (
    <span
      className={`rounded-full px-3 py-1 text-xs ${
        status === "approved" ? "bg-success/10 text-success" : "bg-danger/10 text-danger"
      }`}
    >
      {status}
    </span>
  );
}

interface Props {
  sub: ATSSubmission;
  testing: string | null;
  onTest: (id: string) => void;
  onReview: (id: string, status: "approved" | "rejected") => void;
}

export default function SubmissionRow({ sub, testing, onTest, onReview }: Props) {
  return (
    <div className="border-b border-line px-5 py-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[15px] font-semibold text-ink">{sub.company_name}</div>
          <div className="mt-[3px] text-xs text-dim">
            {sub.ats_type} · slug: <code className="text-accent-soft">{sub.slug}</code> ·{" "}
            {sub.country_flag} {sub.country}
            {sub.submitter_email && ` · ${sub.submitter_email}`}
          </div>
          <div className="mt-0.5 text-[11px] text-faint">
            {new Date(sub.submitted_at).toLocaleString()}
            {sub.pipeline_local && " · 🇪🇬 Local"}
            {sub.pipeline_global && " · 🌐 Global"}
          </div>
          {sub.test_result && <TestResultBadge result={sub.test_result} />}
        </div>

        {sub.status === "pending" ? (
          <div className="flex flex-shrink-0 gap-2">
            <ActionBtn
              onClick={() => onTest(sub.id)}
              label={testing === sub.id ? "Testing..." : "🧪 Test"}
              tone="warning"
            />
            <ActionBtn
              onClick={() => onReview(sub.id, "approved")}
              label="✓ Approve"
              tone="success"
            />
            <ActionBtn
              onClick={() => onReview(sub.id, "rejected")}
              label="✗ Reject"
              tone="danger"
            />
          </div>
        ) : (
          <StatusBadge status={sub.status} />
        )}
      </div>
    </div>
  );
}
