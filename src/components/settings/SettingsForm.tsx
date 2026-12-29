"use client";

import type { SeniorityLevel } from "@/lib/types";
import type { MessageKey } from "@/lib/i18n";
import { useI18n } from "@/components/i18n/LocaleProvider";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import DeleteAccountSection from "@/components/settings/DeleteAccountSection";
import SearchProfileSection from "@/components/settings/SearchProfileSection";
import {
  Section,
  KeywordField,
  Toggle,
  GeminiKeySection,
  SeniorityLevelsSection,
  ScoringWeightsSection,
  SaveBar,
} from "./_shared";

const SENIORITY_LEVELS: { key: SeniorityLevel; labelKey: MessageKey }[] = [
  { key: "junior", labelKey: "settings.seniority.junior" },
  { key: "mid", labelKey: "settings.seniority.mid" },
  { key: "senior", labelKey: "settings.seniority.senior" },
  { key: "staff", labelKey: "settings.seniority.staff" },
];

const SENIORITY_KEYWORD_FIELDS = [
  {
    field: "juniorKeywords",
    titleKey: "settings.juniorKeywords.title",
    placeholderKey: "settings.juniorKeywords.placeholder",
    helperKey: "settings.juniorKeywords.helper",
  },
  {
    field: "midKeywords",
    titleKey: "settings.midKeywords.title",
    placeholderKey: "settings.midKeywords.placeholder",
    helperKey: "settings.midKeywords.helper",
  },
  {
    field: "seniorKeywords",
    titleKey: "settings.seniorKeywords.title",
    placeholderKey: "settings.seniorKeywords.placeholder",
    helperKey: "settings.seniorKeywords.helper",
  },
  {
    field: "staffKeywords",
    titleKey: "settings.staffKeywords.title",
    placeholderKey: "settings.staffKeywords.placeholder",
    helperKey: "settings.staffKeywords.helper",
  },
] as const satisfies readonly {
  field: string;
  titleKey: MessageKey;
  placeholderKey: MessageKey;
  helperKey: MessageKey;
}[];

const FILTER_KEYWORD_FIELDS = [
  {
    field: "excludedKeywords",
    titleKey: "settings.excludedKeywords.title",
    placeholderKey: "settings.excludedKeywords.placeholder",
    helperKey: "settings.excludedKeywords.helper",
  },
  {
    field: "requiredKeywords",
    titleKey: "settings.requiredKeywords.title",
    placeholderKey: "settings.requiredKeywords.placeholder",
    helperKey: "settings.requiredKeywords.helper",
  },
  {
    field: "blacklistedLocations",
    titleKey: "settings.blacklistedLocations.title",
    placeholderKey: "settings.blacklistedLocations.placeholder",
    helperKey: "settings.blacklistedLocations.helper",
  },
  {
    field: "globalBlockedRegions",
    titleKey: "settings.globalBlockedRegions.title",
    placeholderKey: "settings.globalBlockedRegions.placeholder",
    helperKey: "settings.globalBlockedRegions.helper",
  },
  {
    field: "globalAllowedLocations",
    titleKey: "settings.globalAllowedLocations.title",
    placeholderKey: "settings.globalAllowedLocations.placeholder",
    helperKey: "settings.globalAllowedLocations.helper",
  },
] as const satisfies readonly {
  field: string;
  titleKey: MessageKey;
  placeholderKey: MessageKey;
  helperKey: MessageKey;
}[];

export default function SettingsForm() {
  const { t } = useI18n();
  const { data, status, fields, update, toggleSeniorityLevel, save, relocationWeight } =
    useSettingsForm(t);

  if (status.kind === "loading") {
    return <div className="p-8 text-dim">{t("settings.loading")}</div>;
  }

  const hasGeminiKey = data?.profile.has_gemini_key ?? false;
  const seniorityLevels = SENIORITY_LEVELS.map(({ key, labelKey }) => ({
    key,
    label: t(labelKey),
  }));

  return (
    <div className="max-w-[640px] p-8">
      <h1 className="mb-2 text-[22px] font-bold text-ink">{t("settings.title")}</h1>
      <p className="mb-7 text-sm text-dim">{data?.profile.email}</p>

      <GeminiKeySection
        geminiKey={fields.geminiKey}
        onGeminiKeyChange={(v) => update("geminiKey", v)}
        clearGeminiKey={fields.clearGeminiKey}
        onClearGeminiKeyChange={(v) => update("clearGeminiKey", v)}
        hasGeminiKey={hasGeminiKey}
      />

      <KeywordField
        id="expert-skills"
        title={t("settings.expertSkills.title")}
        value={fields.expertSkills}
        onChange={(v) => update("expertSkills", v)}
        rows={3}
        placeholder={t("settings.expertSkills.placeholder")}
        helperText={t("settings.expertSkills.helper")}
      />

      <KeywordField
        id="secondary-skills"
        title={t("settings.secondarySkills.title")}
        value={fields.secondarySkills}
        onChange={(v) => update("secondarySkills", v)}
        placeholder={t("settings.secondarySkills.placeholder")}
      />

      <KeywordField
        id="gemini-prompt"
        title={t("settings.geminiPrompt.title")}
        value={fields.geminiPrompt}
        onChange={(v) => update("geminiPrompt", v)}
        rows={8}
        placeholder={t("settings.geminiPrompt.placeholder")}
        monospace
        helperText={t("settings.geminiPrompt.helper")}
      />

      <SearchProfileSection
        profile={fields.searchProfile}
        sourceCountries={data?.source_countries ?? []}
        onChange={(profile) => update("searchProfile", profile)}
      />

      <Section title={t("settings.section.sourcePipelines")}>
        <p className="mb-3 text-[13px] text-dim">{t("settings.sourcePipelines.description")}</p>
        <Toggle
          checked={fields.pipelineLocal}
          onChange={(value) => update("pipelineLocal", value)}
          label={t("settings.pipelineLocal.label")}
          description={t("settings.pipelineLocal.description")}
        />
        <Toggle
          checked={fields.pipelineGlobal}
          onChange={(value) => update("pipelineGlobal", value)}
          label={t("settings.pipelineGlobal.label")}
          description={t("settings.pipelineGlobal.description")}
        />
      </Section>

      <SeniorityLevelsSection
        levels={seniorityLevels}
        selected={fields.seniorityLevels}
        onToggle={toggleSeniorityLevel}
      />

      {SENIORITY_KEYWORD_FIELDS.map(({ field, titleKey, placeholderKey, helperKey }) => (
        <KeywordField
          key={field}
          id={field}
          title={t(titleKey)}
          value={fields[field]}
          onChange={(v) => update(field, v)}
          placeholder={t(placeholderKey)}
          helperText={t(helperKey)}
        />
      ))}

      <Section title={t("settings.section.emailAlerts")}>
        <Toggle
          checked={fields.emailAlerts}
          onChange={(v) => update("emailAlerts", v)}
          label={t("settings.emailAlerts.label")}
          description={t("settings.emailAlerts.description")}
        />
        <Toggle
          checked={fields.salaryReminders}
          onChange={(v) => update("salaryReminders", v)}
          label={t("settings.salaryReminders.label")}
          description={t("settings.salaryReminders.description")}
        />
      </Section>

      <Section
        title={t("settings.section.jobAgeLimit", { days: fields.jobAgeDays })}
        htmlFor="job-age-days"
      >
        <input
          id="job-age-days"
          type="range"
          min={1}
          max={60}
          value={fields.jobAgeDays}
          onChange={(e) => update("jobAgeDays", parseInt(e.target.value, 10))}
          className="w-full accent-[var(--accent)]"
        />
        <div className="mt-1 flex justify-between text-[11px] text-faint">
          <span>{t("settings.jobAge.min")}</span>
          <span>{t("settings.jobAge.max")}</span>
        </div>
      </Section>

      {FILTER_KEYWORD_FIELDS.map(({ field, titleKey, placeholderKey, helperKey }) => (
        <KeywordField
          key={field}
          id={field}
          title={t(titleKey)}
          value={fields[field]}
          onChange={(v) => update(field, v)}
          placeholder={t(placeholderKey)}
          helperText={t(helperKey)}
        />
      ))}

      <ScoringWeightsSection
        skillWeight={fields.skillWeight}
        recencyWeight={fields.recencyWeight}
        relocationWeight={relocationWeight}
        onSkillWeightChange={(v) => update("skillWeight", v)}
        onRecencyWeightChange={(v) => update("recencyWeight", v)}
      />

      <SaveBar status={status} onSave={save} disabled={relocationWeight < 0} />

      <div className="mt-10 border-t border-line pt-7">
        <DeleteAccountSection />
      </div>
    </div>
  );
}
