"use client";

import { useState } from "react";
import Image from "next/image";
import { GERMANY_PILOT_SEARCH_PROFILE } from "@/lib/search-profile";

export default function OnboardingFlow() {
  const [apiKey, setApiKey] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function complete(choice: "defaults" | "customize" | "germany") {
    const trimmedKey = apiKey.trim();

    if (trimmedKey && !trimmedKey.startsWith("AIza")) {
      setKeyError(
        'This doesn\'t look like a valid Gemini API key (should start with "AIza"). Leave it blank to skip for now â€” you can add it later in Settings.',
      );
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
      setKeyError("Network error. Please try again.");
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
          <h1 className="text-[22px] font-bold text-ink">Welcome to Job Radar</h1>
          <p className="mt-2 text-sm text-dim">Your personal AI-powered job feed</p>
        </div>

        <div className="mb-6 rounded-[10px] border border-line bg-canvas p-4">
          <p className="text-[13px] leading-relaxed text-muted">
            Add your own <strong className="text-accent-soft">Gemini API key</strong> to have jobs
            filtered with your custom prompt. Optional â€” without one, jobs are still shown using
            your settings filters, just clearly marked as not AI-reviewed. You can add or change
            this anytime in Settings.
          </p>
        </div>

        <label htmlFor="onboarding-gemini-key" className="mb-2 block text-[13px] text-muted">
          Gemini API key <span className="text-dim">(optional)</span>
        </label>
        <input
          id="onboarding-gemini-key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="AIza... (leave blank to skip)"
          className={`w-full rounded-lg border bg-canvas px-3.5 py-3 text-sm text-ink ${
            keyError ? "mb-2 border-danger" : "mb-5 border-line"
          }`}
        />
        {keyError && <p className="mb-4 text-xs text-danger">{keyError}</p>}

        <p className="mb-7 text-xs leading-normal text-faint">
          Get a free API key at{" "}
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-soft"
          >
            aistudio.google.com/apikey
          </a>
          . The key is stored encrypted in your profile â€” it never leaves our servers unencrypted,
          and is used only for your own filter and strategy generation.
        </p>

        <p className="mb-4 text-[15px] leading-relaxed text-muted">
          Now choose how you want your feed configured:
        </p>

        <div className="flex flex-col gap-3.5">
          <button
            onClick={() => complete("defaults")}
            disabled={loading}
            className="cursor-pointer rounded-[10px] border border-line bg-canvas px-6 py-5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="mb-1 text-[15px] font-semibold">âš¡ Use platform defaults</div>
            <div className="text-[13px] text-dim">
              Immediately see jobs matched against the default Senior React/Next.js profile. You can
              always customise later.
            </div>
          </button>

          <button
            onClick={() => complete("customize")}
            disabled={loading}
            className="cursor-pointer rounded-[10px] border border-accent bg-panel-2 px-6 py-5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="mb-1 text-[15px] font-semibold text-accent-soft">
              ðŸŽ›ï¸ Customise my profile
            </div>
            <div className="text-[13px] text-dim">
              Open Settings to choose countries, cities, job types, seniority, and your skills.
            </div>
          </button>

          <button
            onClick={() => complete("germany")}
            disabled={loading}
            className="cursor-pointer rounded-[10px] border border-line bg-canvas px-6 py-5 text-left text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="mb-1 text-[15px] font-semibold">
              ðŸ‡©ðŸ‡ª Start with the Germany pilot
            </div>
            <div className="text-[13px] text-dim">
              Search near Buckenhof, Erlangen, and NÃ¼rnberg, plus Germany-wide remote roles.
              Include working-student, part-time, full-time, and other job types, across all
              seniority levels. You can change every preference in Settings.
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
