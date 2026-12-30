import { CANONICAL_CITY_ALIASES, CITY_COUNTRIES } from "./country-data";

/**
 * Diacritic-folded, lowercased, whitespace-collapsed lookup key. Unicode
 * normalization plus combining-mark removal makes identity checks consistent
 * across case and accent variants while preserving the canonical display name
 * separately.
 */
export function foldCityName(value: string): string {
  return value
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

const CANONICAL_CITY_BY_KEY = new Map<string, string>();

for (const [alias, cityCountry] of Object.entries(CITY_COUNTRIES)) {
  const key = foldCityName(alias);
  if (!CANONICAL_CITY_BY_KEY.has(key)) {
    CANONICAL_CITY_BY_KEY.set(key, cityCountry.city);
  }
}
for (const [alias, canonical] of Object.entries(CANONICAL_CITY_ALIASES)) {
  CANONICAL_CITY_BY_KEY.set(foldCityName(alias), canonical);
}

/**
 * Canonical display name for a city when it matches a known city identity or
 * reviewed alias. Unknown cities keep their trimmed, whitespace-collapsed text
 * so new places are never renamed by guesswork.
 */
export function canonicalizeCityName(value: string): string {
  const collapsed = value.trim().replace(/\s+/g, " ");
  if (!collapsed) return "";
  return CANONICAL_CITY_BY_KEY.get(foldCityName(collapsed)) ?? collapsed;
}

/** Stable comparison key for deduplication and matching canonical city values. */
export function cityIdentityKey(value: string): string {
  const canonical = canonicalizeCityName(value);
  return canonical ? foldCityName(canonical) : "";
}
