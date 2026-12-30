import { canonicalizeCityName, resolveKnownCityCountry } from "./city-normalization";
import { COUNTRY_FLAGS, countryFlagFromCode } from "./constants";
import {
  AMBIGUOUS_BARE_COUNTRY_CODES,
  CITY_COUNTRIES,
  COUNTRY_CODES,
  COUNTRY_NAMES,
  LOCATION_COUNTRY_ALIASES,
} from "./country-data";
import type { CityCountry } from "./country-data";
import { classifyEmploymentEvidence } from "./employment-evidence";
import type { JobEmploymentType } from "./types";

export type WorkplaceType = "on_site" | "hybrid" | "remote" | "unknown";

export interface NormalizedPostingLocation {
  sourceLocation: string;
  city: string | null;
  country: string;
  countryCode: string | null;
  countryFlag: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Sorted, precompiled matchers built once at module load. matchCountry and
 * matchKnownCity run per job card and per cron job, so the entries and their
 * regexes must not be rebuilt per call.
 */
const COUNTRY_ALIAS_MATCHERS = Object.entries(COUNTRY_CODES)
  .sort(([a], [b]) => b.length - a.length)
  .map(([alias, code]) => ({
    alias,
    code,
    pattern: new RegExp(`\\b${escapeRegex(alias)}\\b`, "i"),
  }));

const CITY_MATCHERS = Object.entries(CITY_COUNTRIES)
  .sort(([a], [b]) => b.length - a.length)
  .map(([name, city]) => ({
    city,
    pattern: new RegExp(`(?:^|[^\\p{L}])${escapeRegex(name)}(?=$|[^\\p{L}])`, "iu"),
  }));

function matchCountry(location: string): { country: string; code: string } | null {
  const lower = location.toLowerCase();
  for (const { alias, code, pattern } of COUNTRY_ALIAS_MATCHERS) {
    if (pattern.test(lower)) {
      return { country: COUNTRY_NAMES[code] ?? alias, code };
    }
  }
  const codeMatch = location.match(/(?:^|[,\s])([A-Z]{2})(?:$|[,\s])/);
  const bareCode = codeMatch?.[1] === "UK" ? "GB" : codeMatch?.[1];
  if (bareCode && COUNTRY_NAMES[bareCode] && !AMBIGUOUS_BARE_COUNTRY_CODES.has(bareCode)) {
    return { country: COUNTRY_NAMES[bareCode], code: bareCode };
  }
  return null;
}

function cleanCityCandidate(value: string): string | null {
  const candidate = value
    .replace(/\b(remote|hybrid|on[ -]?site|work from home)\b/gi, " ")
    .replace(/\b(office|headquarters|hq)\b/gi, " ")
    .replace(/[()]/g, " ")
    .trim()
    .replace(/^[\s-]+|[\s-]+$/g, "")
    .replace(/\s+/g, " ");
  if (
    !candidate ||
    candidate.length <= 2 ||
    // Region names are not cities: multi-region feed strings ("Europe, EMEA,
    // Germany, European timezones") would otherwise pin city = "Europe" and
    // make the RPC's city predicate demand a literal match no city has.
    /^(worldwide|global|multiple locations|anywhere|unknown|europe|emea|asia|africa|middle east|north america|south america|latam|apac)$/i.test(
      candidate,
    ) ||
    // Timezone windows ("CET (+/- 3 hours)") describe availability, not a place.
    /\btime\s*zone\b/i.test(candidate) ||
    /\b(?:cet|cest|eet|eest|utc|gmt|pst|pdt|mst|mdt|cst|cdt|est|edt|ist|jst)\b/i.test(candidate) ||
    /\d+\s*hours?\b/i.test(candidate)
  ) {
    return null;
  }
  return candidate;
}

function matchKnownCity(location: string): CityCountry | null {
  for (const { city, pattern } of CITY_MATCHERS) {
    if (pattern.test(location)) {
      return city;
    }
  }
  return null;
}

function matchLocationCountry(location: string): { country: string; code: string } | null {
  for (const [alias, resolved] of Object.entries(LOCATION_COUNTRY_ALIASES)) {
    if (new RegExp(`(?:^|[^\\p{L}])${escapeRegex(alias)}(?=$|[^\\p{L}])`, "iu").test(location)) {
      return resolved;
    }
  }
  return null;
}

function isRegionalOrUnspecifiedLocation(location: string): boolean {
  return (
    !location ||
    /\b(global|emea|worldwide|any office|multiple locations|remote|anywhere)\b/i.test(location)
  );
}

const STRUCTURED_POSTAL_PATTERN = /^(?=.*\d)[A-Z0-9][A-Z0-9\s-]{2,11}$/i;
const STRUCTURED_LOCATION_FIELD_COUNT = 6;

interface StructuredLocation {
  city: string;
  country: string;
  code: string;
}

interface CountryResolution {
  country: string;
  code: string;
}

function hasStructuredAddressEvidence(parts: string[]): boolean {
  const [, street, postalCode, locality, countryName] = parts;
  if (!parts[0] || !locality || !countryName) return false;
  if (!street && !postalCode) return false;
  return !postalCode || STRUCTURED_POSTAL_PATTERN.test(postalCode);
}

function resolveStructuredCity(locality: string, countryCode: string): string | null {
  const cityCandidate = cleanCityCandidate(locality);
  if (!cityCandidate) return null;
  if (STRUCTURED_POSTAL_PATTERN.test(cityCandidate)) return null;
  const localityCountry = matchCountry(cityCandidate) ?? matchLocationCountry(cityCandidate);
  if (localityCountry && localityCountry.code !== countryCode) return null;
  const knownCity = matchKnownCity(cityCandidate);
  return canonicalizeCityName(knownCity?.city ?? cityCandidate) || null;
}

/**
 * Greenhouse boards use a six-field pipe-delimited address form:
 * office/label | street | postal code | locality | country | region.
 * Only a single well-formed record with address evidence, a plausible
 * locality, and a resolvable structured country is accepted. Region and
 * postal fields are never used as the city, and malformed, multi-location,
 * or unknown-country records return no city while preserving country/text
 * fallback behavior.
 */
function parseStructuredGreenhouseLocation(location: string): StructuredLocation | null {
  if (location.includes(";")) return null;
  const parts = location.split("|").map((part) => part.trim());
  if (parts.length !== STRUCTURED_LOCATION_FIELD_COUNT) return null;
  if (!hasStructuredAddressEvidence(parts)) return null;
  const country = matchCountry(parts[4]);
  if (!country) return null;
  const city = resolveStructuredCity(parts[3], country.code);
  if (!city) return null;
  return { city, country: country.country, code: country.code };
}

export function isStructuredGreenhouseLocation(location: string): boolean {
  return parseStructuredGreenhouseLocation(location.trim()) !== null;
}

function resolveFallbackCity(
  cityCandidate: string | null,
  cityCountry: CityCountry | null,
): string | null {
  if (cityCountry) return canonicalizeCityName(cityCountry.city) || null;
  if (!cityCandidate) return null;
  if (matchCountry(cityCandidate) || matchLocationCountry(cityCandidate)) return null;
  return canonicalizeCityName(cityCandidate) || null;
}

function resolvePostingCountry(
  sourceLocation: string,
  title: string,
  sourceCountry: CountryResolution | null,
  cityCountry: CityCountry | null,
): CountryResolution | null {
  const sourceResolved = sourceCountry ?? cityCountry ?? matchLocationCountry(sourceLocation);
  if (sourceResolved) return sourceResolved;
  if (!isRegionalOrUnspecifiedLocation(sourceLocation)) return null;
  return matchCountry(title);
}

function buildNormalizedLocation(
  sourceLocation: string,
  city: string | null,
  resolved: CountryResolution | null,
): NormalizedPostingLocation {
  const countryCode = resolved?.code ?? null;
  const countryFlag = resolved
    ? (COUNTRY_FLAGS[resolved.code] ?? countryFlagFromCode(resolved.code) ?? "🌍")
    : "🌍";
  return {
    sourceLocation,
    city,
    country: resolved?.country ?? "Unknown",
    countryCode,
    countryFlag,
  };
}

export function normalizePostingLocation(
  rawLocation: string,
  title = "",
): NormalizedPostingLocation {
  const sourceLocation = rawLocation.trim();
  const structuredLocation = parseStructuredGreenhouseLocation(sourceLocation);
  if (structuredLocation) {
    return buildNormalizedLocation(sourceLocation, structuredLocation.city, {
      country: structuredLocation.country,
      code: structuredLocation.code,
    });
  }

  const sourceCountry = matchCountry(sourceLocation);
  if (sourceLocation.includes("|")) {
    const resolved = resolvePostingCountry(sourceLocation, title, sourceCountry, null);
    return buildNormalizedLocation(sourceLocation, null, resolved);
  }
  const firstPart = sourceLocation.split(/[;,|]/, 1)[0] ?? "";
  const cityCandidate = cleanCityCandidate(firstPart);
  const cityCountry = matchKnownCity(sourceLocation);
  const aliasCityCountry = cityCountry ?? resolveKnownCityCountry(cityCandidate ?? "");
  const city = resolveFallbackCity(cityCandidate, aliasCityCountry);
  const resolved = resolvePostingCountry(sourceLocation, title, sourceCountry, aliasCityCountry);
  return buildNormalizedLocation(sourceLocation, city, resolved);
}

export function inferWorkplaceType(
  rawLocation: string,
  title: string,
  description: string,
  atsValue?: string,
): WorkplaceType {
  const metadata = (atsValue ?? "").toLowerCase().replace(/[ -]/g, "_");
  if (/^(remote|fully_remote|distributed)$/.test(metadata)) return "remote";
  if (/^(hybrid|flexible)$/.test(metadata)) return "hybrid";
  if (/^(on_site|onsite|office)$/.test(metadata)) return "on_site";

  if (/\bremote\b/i.test(rawLocation)) return "remote";

  const locationAndTitle = `${rawLocation} ${title}`;
  if (
    /\b(fully remote|remote-first|remote position|remote role|work from home|home-based)\b/i.test(
      locationAndTitle,
    )
  ) {
    return "remote";
  }
  if (/\bhybrid\b/i.test(locationAndTitle) || /\bhybrid work(?:ing)? model\b/i.test(description)) {
    return "hybrid";
  }
  if (/\b(on[ -]?site|in-office|office-based|office based)\b/i.test(locationAndTitle)) {
    return "on_site";
  }
  return "unknown";
}

export function inferEmploymentTypes(
  providerMetadata?: string,
  title?: string,
  description?: string,
): JobEmploymentType[] {
  return classifyEmploymentEvidence({ providerMetadata, title, description }).employmentTypes;
}

const LANGUAGE_NAMES: Array<[string, RegExp]> = [
  ["German", /\b(german|deutsch(?:e|er|es|en)?)\b/i],
  ["English", /\b(english|englisch)\b/i],
  ["Arabic", /\b(arabic|arabisch)\b/i],
  ["French", /\b(french|französisch|francais|français)\b/i],
  ["Spanish", /\b(spanish|español|espanol|spanisch)\b/i],
  ["Dutch", /\b(dutch|niederländisch|nederlands)\b/i],
];

export interface LanguageClues {
  requirements: string[];
  evidence: string | null;
}

/**
 * Vocabulary that carries no place information. ATS feeds sometimes put the
 * work arrangement ("Hybrid", "In-Office") or a placeholder ("N/A") in the
 * location field; a location made up only of these words (plus punctuation
 * and connectives) says nothing about where the job is.
 */
const NON_PLACE_VOCABULARY =
  /\b(hybrid|in[-\s]?office|onsite|on[-\s]?site|office|headquarters|hq|remote|distributed|flexible|flex|anywhere|any\s+office|n\s*[\/.]\s*a|unknown|location|tbd|none|not\s+specified|or|and)\b/gi;

/**
 * True when a location string carries no place information — only
 * arrangement/placeholder vocabulary, punctuation, or connectives.
 * Unicode-aware: non-Latin place names (東京, Москва) are not stripped.
 */
export function locationHasNoPlaceContent(location: string): boolean {
  return location.replace(NON_PLACE_VOCABULARY, " ").replace(/[^\p{L}]/gu, "").length === 0;
}

export function extractLanguageClues(text: string): LanguageClues {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim());
  const matches = sentences.filter((sentence) =>
    LANGUAGE_NAMES.some(([, pattern]) => pattern.test(sentence)),
  );
  const requirements = LANGUAGE_NAMES.filter(([, pattern]) =>
    matches.some((sentence) => pattern.test(sentence)),
  ).map(([language]) => language);
  return { requirements, evidence: matches[0]?.slice(0, 320) ?? null };
}
