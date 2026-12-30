"use client";

import { useState } from "react";
import Image from "next/image";
import { GERMANY_PILOT_SEARCH_PROFILE } from "@/lib/search-profile";
import { useI18n } from "@/components/i18n/LocaleProvider";

export default function OnboardingFlow() {
  const { t } = useI18n();
  const [apiKey, setApiKey] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function complete(choice: "defaults" | "customize" | "germany") {
    const trimmedKey = apiKey.trim();

    if (trimmedKey && !trimmedKey.startsWith("AIza")) {
      setKeyError(t("onboarding.keyError"));
      return;
    }

    setKeyError(null);
    setLoading(true);
    try {
      const body: Record<string, unknown> = {
        onboarding_complete: true,
      };
      if (trimmedKey) body.gemini_api_key = trimmedKey;
      if (choice === "germany") {
        body.search_profile = GERMANY_PILOT_SEARCH_PROFILE;
        body.seniority_levels = ["junior", "mid", "senior", "staff"];
      }

      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.ok) {
        setKeyError(data.error);
        setLoading(false);
        return;
      }
      window.location.href = choice === "customize" ? "/settings" : "/dashboard";
    } catch {
      setKeyError(t("common.networkErrorRetry"));
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-4 font-sans">
      <div className="w-full max-w-[520px] rounded-2xl border border-line bg-panel px-9 py-10">
        <div className="mb-7 text-center">
          <Image
            src="/icon-192.png"
            alt=""
            width={40}
            height={40}
            className="mb-2 inline-block h-10 w-10"
          />
          <h1 className="text-[22px] font-bold text-ink">{t("onboarding.title")}</h1>
          <p className="mt-2 text-sm text-dim">{t("onboarding.subtitle")}</p>
        </div>

        <div className="mb-6 rounded-[10px] border border-line bg-canvas p-4">
          <p className="text-[13px] leading-relaxed text-muted">
            {t("onboarding.introBefore")}
            <strong className="text-accent-soft">{t("onboarding.introHighlight")}</strong>
            {t("onboarding.introAfter")}
          </p>
        </div>

        <label htmlFor="onboarding-gemini-key" className="mb-2 block text-[13px] text-muted">
          {t("onboarding.keyLabel")} <span className="text-dim">{t("onboarding.keyOptional")}</span>
        </label>
        <input
          id="onboarding-gemini-key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={t("onboarding.keyPlaceholder")}
          className={`w-full rounded-lg border bg-canvas px-3.5 py-3 text-sm text-ink ${
            keyError ? "mb-2 border-danger" : "mb-5 border-line"
          }`}
        />
        {keyError && <p className="mb-4 text-xs text-danger">{keyError}</p>}

        <p className="mb-7 text-xs leading-normal text-faint">
          {t("onboarding.keyLinkBefore")}
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-soft"
          >
            aistudio.google.com/apikey
          </a>
          {t("onboarding.keyLinkAfter")}
        </p>

        <p className="mb-4 text-[15px] leading-relaxed text-muted">
          {t("onboarding.choosePrompt")}
        </p>

        <div className="flex flex-col gap-3.5">
          <button
            onClick={() => complete("defaults")}
            disabled={loading}
            className="cursor-pointer rounded-[10px] border border-line bg-canvas px-6 py-5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="mb-1 text-[15px] font-semibold">{t("onboarding.defaults.title")}</div>
            <div className="text-[13px] text-dim">{t("onboarding.defaults.description")}</div>
          </button>

          <button
            onClick={() => complete("customize")}
            disabled={loading}
            className="cursor-pointer rounded-[10px] border border-accent bg-panel-2 px-6 py-5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="mb-1 text-[15px] font-semibold text-accent-soft">
              {t("onboarding.customize.title")}
            </div>
            <div className="text-[13px] text-dim">{t("onboarding.customize.description")}</div>
          </button>

          <button
            onClick={() => complete("germany")}
            disabled={loading}
            className="cursor-pointer rounded-[10px] border border-line bg-canvas px-6 py-5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="mb-1 text-[15px] font-semibold">{t("onboarding.germany.title")}</div>
            <div className="text-[13px] text-dim">{t("onboarding.germany.description")}</div>
          </button>
        </div>
      </div>
    </div>
  );
}
