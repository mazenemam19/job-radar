import { deMessages, enMessages, type MessageKey, type Messages } from "./messages";

export { deMessages, enMessages };
export type { MessageKey, Messages };

export const SUPPORTED_LOCALES = ["en", "de"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "locale";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type MessageVars = Record<string, string | number>;

export const MESSAGES: Record<Locale, Messages> = {
  en: enMessages,
  de: deMessages,
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

interface LanguageRange {
  tag: string;
  quality: number;
  index: number;
}

function parseLanguageRanges(header: string): LanguageRange[] {
  return header
    .split(",")
    .map((part, index) => {
      const [tagPart, ...params] = part.split(";");
      const tag = (tagPart ?? "").trim().toLowerCase();
      let quality = 1;
      for (const param of params) {
        const [name, rawValue] = param.split("=");
        if (name?.trim().toLowerCase() !== "q") continue;
        const parsed = Number.parseFloat((rawValue ?? "").trim());
        quality = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
      }
      return { tag, quality, index };
    })
    .filter((entry) => entry.tag.length > 0 && entry.quality > 0);
}

export function resolveLocale(preferred?: string | null): Locale {
  if (typeof preferred !== "string") return DEFAULT_LOCALE;
  const value = preferred.trim();
  if (!value) return DEFAULT_LOCALE;

  const direct = value.toLowerCase();
  if (isLocale(direct)) return direct;

  const ranges = parseLanguageRanges(value).sort(
    (a, b) => b.quality - a.quality || a.index - b.index,
  );
  for (const range of ranges) {
    const primary = range.tag.split("-")[0];
    if (isLocale(primary)) return primary;
  }
  return DEFAULT_LOCALE;
}

export function resolveRequestLocale(
  cookieValue: string | null | undefined,
  acceptLanguageHeader: string | null | undefined,
): Locale {
  if (typeof cookieValue === "string") {
    const normalized = cookieValue.trim().toLowerCase();
    if (isLocale(normalized)) return normalized;
  }
  return resolveLocale(acceptLanguageHeader ?? null);
}

export function getMessages(locale: string | null | undefined): Messages {
  return isLocale(locale) ? MESSAGES[locale] : MESSAGES[DEFAULT_LOCALE];
}

function lookup(locale: string | null | undefined, key: string): string | undefined {
  if (!isLocale(locale)) return undefined;
  const messages: Record<string, string | undefined> = MESSAGES[locale];
  const value = messages[key];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function interpolate(template: string, vars?: MessageVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

export function t(locale: string | null | undefined, key: MessageKey, vars?: MessageVars): string {
  const template = lookup(locale, key) ?? lookup(DEFAULT_LOCALE, key) ?? String(key);
  return interpolate(template, vars);
}
