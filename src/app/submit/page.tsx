"use client";

import { useState } from "react";
import Link from "next/link";
import { ATS_TYPES } from "@/lib/constants";
import { useI18n } from "@/components/i18n/LocaleProvider";

const LABEL_CLASS = "mb-1.5 block text-[13px] font-medium text-muted";
const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export default function SubmitPage() {
  const { t } = useI18n();
  const [atsType, setAtsType] = useState("greenhouse");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slugHint = ATS_TYPES.find((a) => a.value === atsType)?.slug_hint ?? "";

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const fd = new FormData(e.currentTarget);
    const body = {
      company_name: fd.get("company_name"),
      ats_type: fd.get("ats_type"),
      slug: fd.get("slug"),
      country: fd.get("country"),
      city: fd.get("city"),
      pipeline_local: fd.get("pipeline_local") === "on",
      pipeline_global: fd.get("pipeline_global") === "on",
      submitter_email: fd.get("submitter_email"),
    };

    try {
      const res = await fetch("/api/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.ok) {
        setSubmitted(true);
      } else {
        setError(data.error);
      }
    } catch {
      setError(t("common.networkErrorRetry"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-start justify-center bg-canvas px-4 py-12 font-sans">
      <div className="w-full max-w-[540px]">
        <Link
          href="/"
          className="mb-5 inline-flex items-center gap-1.5 text-[13px] text-dim no-underline"
        >
          {t("submit.back")}
        </Link>
        <div className="mb-9 text-center">
          <div className="mb-2.5 text-4xl">🏢</div>
          <h1 className="mb-2 text-2xl font-bold text-ink">{t("submit.title")}</h1>
          <p className="text-sm leading-relaxed text-dim">{t("submit.subtitle")}</p>
        </div>

        {submitted ? (
          <div className="rounded-2xl border border-success/40 bg-success/10 p-9 text-center">
            <div className="mb-3 text-4xl">✅</div>
            <h2 className="mb-2 text-lg text-success">{t("submit.success.title")}</h2>
            <p className="text-sm text-success">{t("submit.success.body")}</p>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-line bg-panel px-7 py-8"
          >
            <Field label={t("submit.companyName")} name="company_name" required />

            <div className="mb-[18px]">
              <label htmlFor="submit-ats-type" className={LABEL_CLASS}>
                {t("submit.atsPlatform")}
              </label>
              <select
                id="submit-ats-type"
                name="ats_type"
                value={atsType}
                onChange={(e) => setAtsType(e.target.value)}
                className={INPUT_CLASS}
                required
              >
                {ATS_TYPES.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="mb-[18px]">
              <label htmlFor="submit-slug" className={LABEL_CLASS}>
                {t("submit.atsSlug")}
              </label>
              <input
                id="submit-slug"
                name="slug"
                required
                className={INPUT_CLASS}
                placeholder={slugHint}
              />
              <p className="mt-1 text-[11px] text-faint">{slugHint}</p>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <Field
                label={t("submit.countryCode")}
                name="country"
                placeholder={t("submit.countryPlaceholder")}
                required
              />
              <Field
                label={t("submit.cityOptional")}
                name="city"
                placeholder={t("submit.cityPlaceholder")}
              />
            </div>

            <fieldset className="mb-5 mt-[18px] border-0 p-0">
              <legend className={LABEL_CLASS}>{t("submit.pipelinesLegend")}</legend>
              <div className="mt-1.5 flex flex-col gap-2.5">
                {[
                  [
                    "pipeline_local",
                    t("submit.pipelineLocalLabel"),
                    t("submit.pipelineLocalDescription"),
                  ],
                  [
                    "pipeline_global",
                    t("submit.pipelineGlobalLabel"),
                    t("submit.pipelineGlobalDescription"),
                  ],
                ].map(([name, label, desc]) => (
                  <label key={name} className="flex cursor-pointer items-start gap-2.5">
                    <input type="checkbox" name={name} className="mt-0.5 accent-[var(--accent)]" />
                    <div>
                      <div className="text-sm text-ink">{label}</div>
                      <div className="text-xs text-dim">{desc}</div>
                    </div>
                  </label>
                ))}
              </div>
            </fieldset>

            <Field
              label={t("submit.emailLabel")}
              name="submitter_email"
              type="email"
              placeholder={t("submit.emailPlaceholder")}
            />

            {error && <div className="mb-3.5 text-[13px] text-danger">{error}</div>}

            <button
              type="submit"
              disabled={loading}
              className="w-full cursor-pointer rounded-[10px] border-0 bg-accent py-[13px] text-[15px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? t("submit.submitting") : t("submit.submit")}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  name,
  type = "text",
  placeholder,
  required,
}: {
  label: string;
  name: string;
  type?: string;
  placeholder?: string;
  required?: boolean;
}) {
  const id = `submit-${name}`;
  return (
    <div className="mb-[18px]">
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        placeholder={placeholder}
        required={required}
        className={INPUT_CLASS}
      />
    </div>
  );
}
