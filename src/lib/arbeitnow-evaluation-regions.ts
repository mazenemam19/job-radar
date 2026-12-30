import { canonicalizeCityName } from "./city-normalization";
import { normalizeCountryCode } from "./search-profile";
import { sortNumberRecord } from "./arbeitnow-evaluation-utils";
import {
  ARBEITNOW_REGION_CANONICAL_CITIES,
  type ArbeitnowRegionBreakdown,
} from "./arbeitnow-evaluation-types";
import type { RawJob } from "./types";

const REGION_CITY_SET = new Set<string>(ARBEITNOW_REGION_CANONICAL_CITIES);

export function canonicalCityForJob(job: Pick<RawJob, "city">): string {
  const city = job.city?.trim();
  return city ? canonicalizeCityName(city) : "";
}

export function isErlangenNurembergCity(canonicalCity: string): boolean {
  return REGION_CITY_SET.has(canonicalCity);
}

interface RegionAccumulator {
  total: number;
  resolvedDe: number;
  unresolvedCountry: number;
  otherResolvedCountry: number;
  byCountry: Record<string, number>;
  regionalResolvedDe: number;
  regionalUnresolvedCountry: number;
  regionalOtherCountry: number;
  byCanonicalCityResolvedDe: Record<string, number>;
}

function emptyAccumulator(): RegionAccumulator {
  return {
    total: 0,
    resolvedDe: 0,
    unresolvedCountry: 0,
    otherResolvedCountry: 0,
    byCountry: {},
    regionalResolvedDe: 0,
    regionalUnresolvedCountry: 0,
    regionalOtherCountry: 0,
    byCanonicalCityResolvedDe: Object.fromEntries(
      ARBEITNOW_REGION_CANONICAL_CITIES.map((city) => [city, 0]),
    ),
  };
}

function addCountry(acc: RegionAccumulator, countryCode: string | null): void {
  if (countryCode === null) {
    acc.unresolvedCountry++;
    acc.byCountry.unresolved = (acc.byCountry.unresolved ?? 0) + 1;
    return;
  }
  if (countryCode === "DE") {
    acc.resolvedDe++;
  } else {
    acc.otherResolvedCountry++;
  }
  acc.byCountry[countryCode] = (acc.byCountry[countryCode] ?? 0) + 1;
}

function addRegional(
  acc: RegionAccumulator,
  canonicalCity: string,
  countryCode: string | null,
): void {
  if (!isErlangenNurembergCity(canonicalCity)) return;
  if (countryCode === null) {
    acc.regionalUnresolvedCountry++;
    return;
  }
  if (countryCode === "DE") {
    acc.regionalResolvedDe++;
    acc.byCanonicalCityResolvedDe[canonicalCity] =
      (acc.byCanonicalCityResolvedDe[canonicalCity] ?? 0) + 1;
    return;
  }
  acc.regionalOtherCountry++;
}

export function buildRegionBreakdown(
  jobs: readonly Pick<RawJob, "country_code" | "city">[],
): ArbeitnowRegionBreakdown {
  const acc = emptyAccumulator();
  for (const job of jobs) {
    acc.total++;
    const countryCode = normalizeCountryCode(job.country_code);
    addCountry(acc, countryCode);
    addRegional(acc, canonicalCityForJob(job), countryCode);
  }
  return {
    total: acc.total,
    resolvedDe: acc.resolvedDe,
    unresolvedCountry: acc.unresolvedCountry,
    otherResolvedCountry: acc.otherResolvedCountry,
    byCountry: sortNumberRecord(acc.byCountry),
    erlangenNuremberg: {
      canonicalCities: ARBEITNOW_REGION_CANONICAL_CITIES,
      resolvedDeRegional: acc.regionalResolvedDe,
      unresolvedCountryRegional: acc.regionalUnresolvedCountry,
      otherCountryRegional: acc.regionalOtherCountry,
      byCanonicalCityResolvedDe: sortNumberRecord(acc.byCanonicalCityResolvedDe),
    },
  };
}
