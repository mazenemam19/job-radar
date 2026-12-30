"use client";

import { useState, type FormEvent } from "react";
import type { Pipeline, SalaryCurrency } from "@/lib/types";
import { useI18n } from "@/components/i18n/LocaleProvider";

const CURRENCIES: SalaryCurrency[] = ["EGP", "USD", "EUR", "GBP"];
const PIPELINES: Pipeline[] = ["local", "global"];
const FIELD_LABEL_CLASS = "mb-1.5 block text-xs text-dim";
const FIELD_INPUT_CLASS =
  "w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-[13px] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export function SalarySubmissionForm({ onSubmitted }: { onSubmitted: () => void }) {
  const { t } = useI18n();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const body = {
      role_title: form.get("role_title"),
      years_experience: parseInt(form.get("years_experience") as string, 10),
      amount: parseFloat(form.get("amount") as string),
      currency: form.get("currency"),
      employment_type: form.get("employment_type"),
      work_arrangement: form.get("work_arrangement"),
      pipeline: form.get("pipeline"),
    };

    try {
      const response = await fetch("/api/salary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (data.ok) {
        onSubmitted();
      } else {
        setError(data.error ?? t("salary.form.errorFallback"));
      }
    } catch {
      setError(t("common.networkError"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mb-7 rounded-xl border border-line bg-panel p-6">
      <h3 className="mb-5 text-[15px] text-ink">{t("salary.form.title")}</h3>

      <div className="grid grid-cols-2 gap-3.5">
        <Field
          label={t("salary.form.roleTitle")}
          name="role_title"
          type="text"
          placeholder="Senior Frontend Engineer"
          required
        />
        <Field
          label={t("salary.form.yearsExperience")}
          name="years_experience"
          type="number"
          placeholder="5"
          required
        />
        <Field
          label={t("salary.form.monthlySalary")}
          name="amount"
          type="number"
          placeholder="15000"
          min="0.01"
          step="0.01"
          required
        />
        <SelectField
          label={t("salary.form.currency")}
          name="currency"
          options={CURRENCIES.map((currency) => ({ v: currency, l: currency }))}
        />
        <SelectField
          label={t("salary.form.employmentType")}
          name="employment_type"
          options={[
            { v: "full-time", l: t("salary.form.employment.fullTime") },
            { v: "part-time", l: t("salary.form.employment.partTime") },
            { v: "contract", l: t("salary.form.employment.contract") },
            { v: "freelance", l: t("salary.form.employment.freelance") },
          ]}
        />
        <SelectField
          label={t("salary.form.workArrangement")}
          name="work_arrangement"
          options={[
            { v: "onsite", l: t("salary.form.arrangement.onsite") },
            { v: "remote", l: t("salary.form.arrangement.remote") },
            { v: "hybrid", l: t("salary.form.arrangement.hybrid") },
          ]}
        />
        <SelectField
          label={t("salary.form.pipeline")}
          name="pipeline"
          options={PIPELINES.map((pipeline) => ({
            v: pipeline,
            l: t(
              pipeline === "local" ? "salary.form.pipeline.local" : "salary.form.pipeline.global",
            ),
          }))}
        />
      </div>

      {error && <div className="mt-2.5 text-[13px] text-danger">{error}</div>}

      <p className="mb-0 mt-3 text-xs text-dim">{t("salary.form.note")}</p>

      <button
        type="submit"
        disabled={submitting}
        className="mt-5 cursor-pointer rounded-lg border-0 bg-accent px-6 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? t("salary.form.submitting") : t("salary.form.submit")}
      </button>
    </form>
  );
}

function Field({
  label,
  name,
  type,
  placeholder,
  min,
  step,
  required,
}: {
  label: string;
  name: string;
  type: string;
  placeholder?: string;
  min?: string;
  step?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label htmlFor={`salary-${name}`} className={FIELD_LABEL_CLASS}>
        {label}
      </label>
      <input
        id={`salary-${name}`}
        name={name}
        type={type}
        placeholder={placeholder}
        min={min}
        step={step}
        required={required}
        className={FIELD_INPUT_CLASS}
      />
    </div>
  );
}

function SelectField({
  label,
  name,
  options,
}: {
  label: string;
  name: string;
  options: { v: string; l: string }[];
}) {
  return (
    <div>
      <label htmlFor={`salary-${name}`} className={FIELD_LABEL_CLASS}>
        {label}
      </label>
      <select id={`salary-${name}`} name={name} className={FIELD_INPUT_CLASS}>
        {options.map((option) => (
          <option key={option.v} value={option.v}>
            {option.l}
          </option>
        ))}
      </select>
    </div>
  );
}
