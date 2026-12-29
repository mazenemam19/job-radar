"use client";

import { useState } from "react";
import {
  GERMANY_PILOT_SEARCH_PROFILE,
  JOB_EMPLOYMENT_TYPES,
  WORKPLACE_TYPES,
} from "@/lib/search-profile";
import type {
  JobEmploymentType,
  JobSearchProfile,
  SearchLocationPreference,
  SourceCountryOption,
  WorkplaceType,
} from "@/lib/types";
import type { MessageKey } from "@/lib/i18n";
import { useI18n } from "@/components/i18n/LocaleProvider";
import { INPUT_CLASS, Section } from "./_shared";

const WORKPLACE_LABEL_KEYS: Record<WorkplaceType, MessageKey> = {
  on_site: "settings.searchProfile.workplace.onSite",
  hybrid: "settings.searchProfile.workplace.hybrid",
  remote: "settings.searchProfile.workplace.remote",
};

const EMPLOYMENT_LABEL_KEYS: Record<JobEmploymentType, MessageKey> = {
  full_time: "settings.searchProfile.employment.fullTime",
  part_time: "settings.searchProfile.employment.partTime",
  working_student: "settings.searchProfile.employment.workingStudent",
  internship: "settings.searchProfile.employment.internship",
  contract: "settings.searchProfile.employment.contract",
  temporary: "settings.searchProfile.employment.temporary",
  mini_job: "settings.searchProfile.employment.miniJob",
  apprenticeship: "settings.searchProfile.employment.apprenticeship",
  freelance: "settings.searchProfile.employment.freelance",
  other: "settings.searchProfile.employment.other",
};

function parseCities(value: string): string[] {
  return value
    .split(",")
    .map((city) => city.trim())
    .filter(Boolean);
}

function SelectionButton<T extends string>({
  value,
  selected,
  label,
  onToggle,
}: {
  value: T;
  selected: boolean;
  label: string;
  onToggle: (value: T) => void;
}) {
  return (
    <button
      key={value}
      type="button"
      role="switch"
      aria-checked={selected}
      onClick={() => onToggle(value)}
      className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs transition-colors ${
        selected ? "border-accent bg-accent/15 text-accent-soft" : "border-line text-muted"
      }`}
    >
      {label}
    </button>
  );
}

export default function SearchProfileSection({
  profile,
  sourceCountries,
  onChange,
}: {
  profile: JobSearchProfile;
  sourceCountries: SourceCountryOption[];
  onChange: (profile: JobSearchProfile) => void;
}) {
  const { t } = useI18n();
  const [addingLocation, setAddingLocation] = useState(false);
  const [newCountryCode, setNewCountryCode] = useState("");
  const [newCountryName, setNewCountryName] = useState("");

  function updateLocation(index: number, patch: Partial<SearchLocationPreference>) {
    onChange({
      ...profile,
      locations: profile.locations.map((location, i) =>
        i === index ? { ...location, ...patch } : location,
      ),
    });
  }

  function toggleWorkplaceType(value: WorkplaceType) {
    const next = new Set(profile.workplace_types);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onChange({ ...profile, workplace_types: Array.from(next) });
  }

  function toggleEmploymentType(value: JobEmploymentType) {
    const next = new Set(profile.employment_types);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onChange({ ...profile, employment_types: Array.from(next) });
  }

  function toggleSourceCountry(code: string) {
    const next = profile.source_country_exclusions.includes(code)
      ? profile.source_country_exclusions.filter((existing) => existing !== code)
      : [...profile.source_country_exclusions, code];
    onChange({ ...profile, source_country_exclusions: next });
  }

  function addLocation() {
    const countryCode = newCountryCode.trim().toUpperCase();
    const countryName = newCountryName.trim();
    if (!/^[A-Z]{2}$/.test(countryCode) || !countryName) return;

    onChange({
      ...profile,
      locations: [
        ...profile.locations,
        {
          country_code: countryCode,
          country_name: countryName,
          cities: [],
          country_wide: false,
          remote_countrywide: false,
        },
      ],
    });
    setNewCountryCode("");
    setNewCountryName("");
    setAddingLocation(false);
  }

  return (
    <Section title={t("settings.searchProfile.title")}>
      <p className="mb-4 text-[13px] leading-relaxed text-dim">
        {t("settings.searchProfile.description")}
      </p>

      <div className="mb-5 space-y-4">
        {profile.locations.map((location, index) => (
          <div
            key={`${location.country_code}-${index}`}
            className="rounded-lg border border-line p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <strong className="text-sm text-ink">
                {location.country_name} ({location.country_code})
              </strong>
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...profile,
                    locations: profile.locations.filter((_, i) => i !== index),
                  })
                }
                className="text-xs text-danger hover:underline"
              >
                {t("common.remove")}
              </button>
            </div>
            <label className="mb-3 block text-xs text-muted">
              {t("settings.searchProfile.citiesLabel")}
              <input
                value={location.cities.join(", ")}
                onChange={(event) =>
                  updateLocation(index, { cities: parseCities(event.target.value) })
                }
                placeholder={t("settings.searchProfile.citiesPlaceholder")}
                className={`${INPUT_CLASS} mt-1`}
              />
            </label>
            <div className="space-y-2">
              <label className="flex items-start gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={location.country_wide}
                  onChange={(event) =>
                    updateLocation(index, { country_wide: event.target.checked })
                  }
                  className="mt-0.5 accent-[var(--accent)]"
                />
                {t("settings.searchProfile.countryWide", { country: location.country_name })}
              </label>
              <label className="flex items-start gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={location.remote_countrywide}
                  onChange={(event) =>
                    updateLocation(index, { remote_countrywide: event.target.checked })
                  }
                  className="mt-0.5 accent-[var(--accent)]"
                />
                {t("settings.searchProfile.remoteCountrywide", {
                  country: location.country_name,
                })}
              </label>
            </div>
          </div>
        ))}
      </div>

      {addingLocation ? (
        <div className="mb-5 grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <input
            aria-label={t("settings.searchProfile.countryCodeAria")}
            value={newCountryCode}
            onChange={(event) => setNewCountryCode(event.target.value.toUpperCase().slice(0, 2))}
            placeholder={t("settings.searchProfile.countryCodePlaceholder")}
            className={INPUT_CLASS}
            maxLength={2}
          />
          <input
            aria-label={t("settings.searchProfile.countryNameAria")}
            value={newCountryName}
            onChange={(event) => setNewCountryName(event.target.value)}
            placeholder={t("settings.searchProfile.countryNamePlaceholder")}
            className={INPUT_CLASS}
          />
          <button
            type="button"
            onClick={addLocation}
            disabled={!/^[A-Z]{2}$/.test(newCountryCode.trim()) || !newCountryName.trim()}
            className="rounded-lg border border-accent px-3 py-2 text-xs text-accent-ink disabled:opacity-40"
          >
            {t("common.add")}
          </button>
          <button
            type="button"
            onClick={() => setAddingLocation(false)}
            className="text-left text-xs text-dim hover:underline sm:col-span-3"
          >
            {t("common.cancel")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAddingLocation(true)}
          className="mb-5 rounded-lg border border-line px-3 py-2 text-xs text-accent-ink hover:border-accent"
        >
          {t("settings.searchProfile.addCountry")}
        </button>
      )}

      <div className="mb-5">
        <h4 className="mb-2 text-xs font-semibold text-muted">
          {t("settings.searchProfile.workplace")}
        </h4>
        <p className="mb-2 text-[11px] text-dim">{t("settings.searchProfile.workplaceHint")}</p>
        <div className="flex flex-wrap gap-2">
          {WORKPLACE_TYPES.map((value) => (
            <SelectionButton
              key={value}
              value={value}
              label={t(WORKPLACE_LABEL_KEYS[value])}
              selected={profile.workplace_types.includes(value)}
              onToggle={toggleWorkplaceType}
            />
          ))}
        </div>
      </div>

      <div className="mb-5">
        <h4 className="mb-2 text-xs font-semibold text-muted">
          {t("settings.searchProfile.employmentTypes")}
        </h4>
        <p className="mb-2 text-[11px] text-dim">{t("settings.searchProfile.employmentHint")}</p>
        <div className="flex flex-wrap gap-2">
          {JOB_EMPLOYMENT_TYPES.map((value) => (
            <SelectionButton
              key={value}
              value={value}
              label={t(EMPLOYMENT_LABEL_KEYS[value])}
              selected={profile.employment_types.includes(value)}
              onToggle={toggleEmploymentType}
            />
          ))}
        </div>
      </div>

      {sourceCountries.length > 0 && (
        <div className="mb-5">
          <h4 className="mb-2 text-xs font-semibold text-muted">
            {t("settings.searchProfile.sourceCountries")}
          </h4>
          <p className="mb-2 text-[11px] text-dim">
            {t("settings.searchProfile.sourceCountriesHint")}
          </p>
          <div className="flex flex-wrap gap-2">
            {sourceCountries.map((country) => {
              const excluded = profile.source_country_exclusions.includes(country.code);
              return (
                <button
                  key={country.code}
                  type="button"
                  role="switch"
                  aria-checked={excluded}
                  title={
                    excluded
                      ? t("settings.searchProfile.hideSourceTooltip", {
                          country: country.name,
                        })
                      : t("settings.searchProfile.showSourceTooltip", {
                          country: country.name,
                        })
                  }
                  onClick={() => toggleSourceCountry(country.code)}
                  className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs transition-colors ${
                    excluded
                      ? "border-danger bg-danger/10 text-danger line-through"
                      : "border-line text-muted"
                  }`}
                >
                  {country.flag} {country.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => onChange(structuredClone(GERMANY_PILOT_SEARCH_PROFILE))}
        className="rounded-lg border border-line px-3 py-2 text-xs text-accent-ink hover:border-accent"
      >
        {t("settings.searchProfile.germanyPilot")}
      </button>
    </Section>
  );
}
