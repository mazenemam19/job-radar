import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { commonEn } from "../i18n/messages/common";
import { dashboardEn } from "../i18n/messages/dashboard";
import { trackerEn } from "../i18n/messages/tracker";
import { salaryEn } from "../i18n/messages/salary";
import { pipelineEn } from "../i18n/messages/pipeline";
import { onboardingEn } from "../i18n/messages/onboarding";
import { submitEn } from "../i18n/messages/submit";
import { settingsEn } from "../i18n/messages/settings";
import { searchProfileEn } from "../i18n/messages/search-profile";
import { accountEn } from "../i18n/messages/account";
import LocaleProvider, { useI18n } from "@/components/i18n/LocaleProvider";
import {
  DEFAULT_LOCALE,
  MESSAGES,
  SUPPORTED_LOCALES,
  deMessages,
  enMessages,
  getMessages,
  isLocale,
  resolveLocale,
  resolveRequestLocale,
  t,
  type MessageKey,
  type Messages,
} from "../i18n";

describe("message dictionaries", () => {
  it("exposes en and de as the supported locales with en as default", () => {
    expect(SUPPORTED_LOCALES).toEqual(["en", "de"]);
    expect(DEFAULT_LOCALE).toBe("en");
  });

  it("has identical keys in en and de with no empty values", () => {
    const enKeys = Object.keys(enMessages).sort();
    const deKeys = Object.keys(deMessages).sort();
    expect(deKeys).toEqual(enKeys);

    for (const key of enKeys) {
      expect(enMessages[key as MessageKey].trim().length).toBeGreaterThan(0);
      expect(deMessages[key as MessageKey].trim().length).toBeGreaterThan(0);
    }
  });

  it("contains no duplicate keys across message modules", () => {
    const modules = [
      commonEn,
      dashboardEn,
      trackerEn,
      salaryEn,
      pipelineEn,
      onboardingEn,
      submitEn,
      settingsEn,
      searchProfileEn,
      accountEn,
    ];
    const moduleKeyCount = modules.reduce((total, mod) => total + Object.keys(mod).length, 0);
    expect(Object.keys(enMessages).length).toBe(moduleKeyCount);
    expect(MESSAGES.de).toBe(deMessages);
  });
});

describe("Accept-Language parsing edge cases", () => {
  it("rejects malformed or out-of-range q values", () => {
    expect(resolveLocale("de;q=abc")).toBe("en");
    expect(resolveLocale("de;q=1.5")).toBe("en");
    expect(resolveLocale("de;q=-1")).toBe("en");
    expect(resolveLocale("de;q=0.5, en;q=0.9")).toBe("en");
  });
});

describe("isLocale", () => {
  it("accepts supported locale codes only", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("de")).toBe(true);
    expect(isLocale("EN")).toBe(false);
    expect(isLocale("de-DE")).toBe(false);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale("")).toBe(false);
    expect(isLocale(null)).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(isLocale(42)).toBe(false);
    expect(isLocale({})).toBe(false);
  });
});

describe("resolveLocale", () => {
  it("resolves direct locale codes", () => {
    expect(resolveLocale("en")).toBe("en");
    expect(resolveLocale("de")).toBe("de");
    expect(resolveLocale(" DE ")).toBe("de");
  });

  it("picks German from a region-tagged Accept-Language header", () => {
    expect(resolveLocale("de-DE,de;q=0.9,en;q=0.8")).toBe("de");
    expect(resolveLocale("de-DE")).toBe("de");
    expect(resolveLocale("de-AT")).toBe("de");
  });

  it("respects quality weights and skips unsupported languages", () => {
    expect(resolveLocale("fr-FR,de;q=0.7,en;q=0.5")).toBe("de");
    expect(resolveLocale("en-US,en;q=0.9,de;q=0.8")).toBe("en");
    expect(resolveLocale("en;q=0.5, de;q=0.9")).toBe("de");
    expect(resolveLocale("de;q=0,en;q=0.5")).toBe("en");
    expect(resolveLocale("*")).toBe("en");
  });

  it("falls back to English for unsupported, empty, null, or garbage input", () => {
    expect(resolveLocale("fr-FR")).toBe("en");
    expect(resolveLocale("")).toBe("en");
    expect(resolveLocale("   ")).toBe("en");
    expect(resolveLocale(null)).toBe("en");
    expect(resolveLocale(undefined)).toBe("en");
    expect(resolveLocale("not-a-locale;;;q=abc")).toBe("en");
    expect(resolveLocale("<script>")).toBe("en");
  });
});

describe("resolveRequestLocale", () => {
  it("prefers a valid cookie over the Accept-Language header", () => {
    expect(resolveRequestLocale("de", "en-US,en;q=0.9")).toBe("de");
    expect(resolveRequestLocale("en", "de-DE,de;q=0.9")).toBe("en");
  });

  it("falls back to header detection when the cookie is missing or invalid", () => {
    expect(resolveRequestLocale(undefined, "de-DE,de;q=0.9,en;q=0.8")).toBe("de");
    expect(resolveRequestLocale(null, "de-DE")).toBe("de");
    expect(resolveRequestLocale("garbage", "de-DE")).toBe("de");
  });

  it("falls back to English when neither source yields a supported locale", () => {
    expect(resolveRequestLocale(null, null)).toBe("en");
    expect(resolveRequestLocale(undefined, undefined)).toBe("en");
    expect(resolveRequestLocale("garbage", "fr-FR")).toBe("en");
    expect(resolveRequestLocale("", "")).toBe("en");
  });
});

describe("getMessages", () => {
  it("returns the matching dictionary and falls back to English", () => {
    expect(getMessages("de")).toBe(deMessages);
    expect(getMessages("en")).toBe(enMessages);
    expect(getMessages("fr")).toBe(enMessages);
    expect(getMessages(null)).toBe(enMessages);
    expect(getMessages(undefined)).toBe(enMessages);
  });
});

describe("t", () => {
  it("returns localized copy for known keys", () => {
    expect(t("en", "nav.settings")).toBe("Settings");
    expect(t("de", "nav.settings")).toBe("Einstellungen");
    expect(t("en", "settings.title")).toBe("Settings");
    expect(t("de", "settings.title")).toBe("Einstellungen");
  });

  it("interpolates variables", () => {
    expect(t("en", "dashboard.tab.all", { count: 7 })).toBe("All (7)");
    expect(t("de", "dashboard.tab.all", { count: 7 })).toBe("Alle (7)");
    expect(t("en", "settings.searchProfile.countryWide", { country: "Germany" })).toBe(
      "Include on-site and hybrid roles anywhere in Germany",
    );
    expect(t("de", "settings.searchProfile.countryWide", { country: "Deutschland" })).toBe(
      "Vor-Ort- und Hybrid-Rollen überall in Deutschland einschließen",
    );
    expect(t("en", "dashboard.pipelineLog", { total: 120, after: 8 })).toBe(
      "· 120 fetched → 8 after your Gemini filter",
    );
  });

  it("leaves unknown placeholders intact", () => {
    expect(t("en", "dashboard.tab.all", {})).toBe("All ({count})");
  });

  it("falls back to English for an unknown or null locale", () => {
    expect(t("fr", "nav.settings")).toBe("Settings");
    expect(t("de-DE", "nav.settings")).toBe("Settings");
    expect(t(null, "nav.settings")).toBe("Settings");
    expect(t(undefined, "nav.settings")).toBe("Settings");
  });

  it("falls back to English when a German key is missing or empty", () => {
    const de = MESSAGES.de as Partial<Messages>;
    const key: MessageKey = "nav.settings";
    const original = de[key];
    try {
      delete de[key];
      expect(t("de", key)).toBe("Settings");
      de[key] = "";
      expect(t("de", key)).toBe("Settings");
    } finally {
      de[key] = original;
    }
    expect(t("de", key)).toBe("Einstellungen");
  });

  it("returns the key itself for unknown keys without throwing", () => {
    const unknownKey = "missing.key" as unknown as MessageKey;
    expect(t("en", unknownKey)).toBe("missing.key");
    expect(t("de", unknownKey)).toBe("missing.key");
    expect(t(null, unknownKey)).toBe("missing.key");
  });
});

describe("LocaleProvider", () => {
  function Consumer() {
    const { locale, t } = useI18n();
    return createElement("span", { "data-locale": locale }, t("nav.settings"));
  }

  it("renders German messages inside a German provider", () => {
    const html = renderToStaticMarkup(
      createElement(LocaleProvider, { locale: "de" }, createElement(Consumer)),
    );
    expect(html).toBe('<span data-locale="de">Einstellungen</span>');
  });

  it("falls back to English outside a provider", () => {
    const html = renderToStaticMarkup(createElement(Consumer));
    expect(html).toBe('<span data-locale="en">Settings</span>');
  });
});
