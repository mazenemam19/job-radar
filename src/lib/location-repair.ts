import { canonicalizeCityName } from "./city-normalization";
import { isStructuredGreenhouseLocation, normalizePostingLocation } from "./job-normalization";

export interface LocationIdentityRow {
  id: string;
  source_name?: string | null;
  location: string;
  source_location?: string | null;
  title: string;
  city: string | null;
  country: string;
  country_code: string | null;
  country_flag: string;
}

export interface LocationIdentityPayload {
  city: string | null;
  country: string;
  country_code: string | null;
  country_flag: string;
}

function storedSourceLocation(row: Pick<LocationIdentityRow, "location" | "source_location">) {
  return row.source_location?.trim() || row.location.trim();
}

function sameLocationIdentity(row: LocationIdentityRow, payload: LocationIdentityPayload): boolean {
  return (
    (row.city ?? null) === payload.city &&
    row.country === payload.country &&
    row.country_code === payload.country_code &&
    row.country_flag === payload.country_flag
  );
}

/**
 * Plans an idempotent repair for an existing raw_jobs row using the real
 * posting normalizer. Structured Greenhouse rows repair their full location
 * identity from the structured evidence; other rows only canonicalize an
 * existing city alias without rewriting their stored country classification.
 * Returns null when nothing changes.
 */
export function planLocationRepair(row: LocationIdentityRow): LocationIdentityPayload | null {
  const sourceLocation = storedSourceLocation(row);

  if (isStructuredGreenhouseLocation(sourceLocation)) {
    const normalized = normalizePostingLocation(sourceLocation, row.title);
    const payload: LocationIdentityPayload = {
      city: normalized.city,
      country: normalized.country,
      country_code: normalized.countryCode,
      country_flag: normalized.countryFlag,
    };
    return sameLocationIdentity(row, payload) ? null : payload;
  }

  if (!row.city) return null;
  const city = canonicalizeCityName(row.city);
  if (!city || city === row.city) return null;
  const payload: LocationIdentityPayload = {
    city,
    country: row.country,
    country_code: row.country_code,
    country_flag: row.country_flag,
  };
  return sameLocationIdentity(row, payload) ? null : payload;
}

export function locationRepairKey(payload: LocationIdentityPayload): string {
  return JSON.stringify(payload);
}

export function formatLocationRepairSample(
  row: Pick<LocationIdentityRow, "id" | "source_name" | "location" | "city" | "country_code">,
  payload: LocationIdentityPayload,
): string {
  const before = `${row.city ?? "∅"} (${row.country_code ?? "∅"})`;
  const after = `${payload.city ?? "∅"} (${payload.country_code ?? "∅"})`;
  const location = row.location.length > 160 ? `${row.location.slice(0, 157)}...` : row.location;
  return `${row.id} [${row.source_name ?? "unknown source"}]: ${before} -> ${after} | ${location}`;
}
