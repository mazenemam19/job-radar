"use client";

export const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[13px] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export const TH_CLASS =
  "border-b border-line px-3.5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-dim";

export const TD_CLASS = "border-b border-line px-3.5 py-3 text-[13px] text-ink";

export const LABEL_CLASS = "mb-1.5 block text-[11px] font-medium text-dim";

const ACTION_TONES = {
  accent: "border-accent text-accent-soft",
  danger: "border-danger text-danger",
  warning: "border-warning text-warning",
  success: "border-success text-success",
} as const;

export type ActionTone = keyof typeof ACTION_TONES;

export function ActionBtn({
  onClick,
  label,
  tone = "accent",
}: {
  onClick: () => void;
  label: string;
  tone?: ActionTone;
}) {
  return (
    <button
      onClick={onClick}
      className={`mr-1.5 cursor-pointer rounded-md border bg-transparent px-3 py-1 text-xs ${ACTION_TONES[tone]}`}
    >
      {label}
    </button>
  );
}

export function FormField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={INPUT_CLASS}
      />
    </div>
  );
}

export function Section2({
  title,
  children,
  htmlFor,
}: {
  title: string;
  children: React.ReactNode;
  /** When the section wraps exactly one form control, pass its id to render
   *  an associated <label> instead of a plain heading. */
  htmlFor?: string;
}) {
  const headingClass = "mb-2.5 block text-xs font-semibold uppercase tracking-wide text-muted";
  return (
    <div className="mb-6">
      {htmlFor ? (
        <label htmlFor={htmlFor} className={headingClass}>
          {title}
        </label>
      ) : (
        <h3 className={headingClass}>{title}</h3>
      )}
      {children}
    </div>
  );
}
