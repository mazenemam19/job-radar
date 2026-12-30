"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import {
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
  SUPPORTED_LOCALES,
  type Locale,
  type MessageKey,
} from "@/lib/i18n";
import { useI18n } from "./LocaleProvider";

const LOCALE_LABEL_KEYS: Record<Locale, MessageKey> = {
  en: "locale.english",
  de: "locale.german",
};

const SHORT_LABELS: Record<Locale, string> = {
  en: "EN",
  de: "DE",
};

function persistLocaleCookie(next: Locale) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
}

export default function LocaleToggle() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function selectLocale(next: Locale) {
    if (isPending || next === locale) return;
    persistLocaleCookie(next);
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <div
      role="group"
      aria-label={t("locale.label")}
      aria-busy={isPending}
      className="inline-flex shrink-0 items-center rounded-md border border-line bg-panel-2 p-0.5"
    >
      {SUPPORTED_LOCALES.map((code) => {
        const active = code === locale;
        return (
          <button
            key={code}
            type="button"
            onClick={() => selectLocale(code)}
            aria-pressed={active}
            aria-label={t(LOCALE_LABEL_KEYS[code])}
            title={t(LOCALE_LABEL_KEYS[code])}
            disabled={isPending}
            className={`min-h-6 cursor-pointer rounded px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-wait ${
              active ? "bg-accent/15 text-accent-soft" : "text-dim hover:text-muted"
            }`}
          >
            {SHORT_LABELS[code]}
          </button>
        );
      })}
    </div>
  );
}
