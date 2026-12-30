import {
  ALIAS_CITY_COUNTRIES,
  CANONICAL_CITY_ALIASES,
  CITY_COUNTRIES,
  type CityCountry,
} from "./country-data";

/**
 * Diacritic-folded, lowercased, whitespace-collapsed lookup key used for
 * reviewed alias resolution. Unknown cities are not folded for identity
 * comparison, so distinct places like Münster and Munster stay separate.
 */
function foldCityName(value: string): string {
  return value
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ı/g, "i")
    .replace(/ł/g, "l")
    .replace(/ø/g, "o")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

const CANONICAL_CITY_BY_KEY = new Map<string, string>();
const KNOWN_CITY_COUNTRY_BY_KEY = new Map<string, CityCountry>();

for (const [alias, cityCountry] of Object.entries(CITY_COUNTRIES)) {
  const key = foldCityName(alias);
  if (!CANONICAL_CITY_BY_KEY.has(key)) {
    CANONICAL_CITY_BY_KEY.set(key, cityCountry.city);
  }
  KNOWN_CITY_COUNTRY_BY_KEY.set(foldCityName(cityCountry.city), cityCountry);
}
for (const [alias, canonical] of Object.entries(CANONICAL_CITY_ALIASES)) {
  CANONICAL_CITY_BY_KEY.set(foldCityName(alias), canonical);
}
for (const [canonical, cityCountry] of Object.entries(ALIAS_CITY_COUNTRIES)) {
  KNOWN_CITY_COUNTRY_BY_KEY.set(foldCityName(canonical), cityCountry);
}

function collapseCityText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Canonical display name for a city when it matches a known city identity or
 * reviewed alias. Unknown cities keep their trimmed, whitespace-collapsed text
 * so new places are never renamed by guesswork.
 */
export function canonicalizeCityName(value: string): string {
  const collapsed = collapseCityText(value);
  if (!collapsed) return "";
  return CANONICAL_CITY_BY_KEY.get(foldCityName(collapsed)) ?? collapsed;
}

/** Known-city country for a canonical city display or reviewed alias, when one is reviewed. */
export function resolveKnownCityCountry(value: string): CityCountry | null {
  const collapsed = collapseCityText(value);
  if (!collapsed) return null;
  const canonical = canonicalizeCityName(collapsed);
  return KNOWN_CITY_COUNTRY_BY_KEY.get(foldCityName(canonical)) ?? null;
}

/** Stable comparison key for canonical city values; unknown cities preserve diacritics. */
export function cityIdentityKey(value: string): string {
  const collapsed = collapseCityText(value);
  if (!collapsed) return "";
  const resolved = CANONICAL_CITY_BY_KEY.get(foldCityName(collapsed));
  if (resolved) return `known:${foldCityName(resolved)}`;
  return `unknown:${collapsed.toLowerCase()}`;
}
