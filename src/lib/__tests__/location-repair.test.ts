import { describe, expect, it } from "vitest";
import { formatLocationRepairSample, planLocationRepair } from "../location-repair";
import type { LocationIdentityRow } from "../location-repair";

const baseRow: LocationIdentityRow = {
  id: "greenhouse_auto1_1",
  source_name: "AUTO1 Group",
  location: "Nuremberg, Germany",
  source_location: "Nuremberg, Germany",
  title: "Frontend Engineer",
  city: "Nuremberg",
  country: "Germany",
  country_code: "DE",
  country_flag: "🇩🇪",
};

describe("location repair backfill planning", () => {
  it("plans and applies a canonical city repair idempotently", () => {
    const first = planLocationRepair(baseRow);
    expect(first).toEqual({
      city: "Nürnberg",
      country: "Germany",
      country_code: "DE",
      country_flag: "🇩🇪",
    });
    expect(Object.keys(first ?? {}).sort()).toEqual([
      "city",
      "country",
      "country_code",
      "country_flag",
    ]);

    const repaired = { ...baseRow, ...first };
    expect(planLocationRepair(repaired)).toBeNull();
    expect(repaired.id).toBe(baseRow.id);
    expect(repaired.location).toBe(baseRow.location);
    expect(repaired.source_location).toBe(baseRow.source_location);
  });

  it("repairs structured Fürth rows and keeps non-German aggregator locations non-German", () => {
    const furthLocation = "DE Fürth 320|Hans-Vogel-Straße 125|90765|Fürth|Germany|Bavaria";
    const furthRow: LocationIdentityRow = {
      ...baseRow,
      id: "greenhouse_auto1_furth",
      location: furthLocation,
      source_location: furthLocation,
      city: "DE Fürth 320",
    };
    const furthPayload = planLocationRepair(furthRow);
    expect(furthPayload).toMatchObject({
      city: "Fürth",
      country: "Germany",
      country_code: "DE",
    });
    expect(planLocationRepair({ ...furthRow, ...furthPayload })).toBeNull();

    const franceLocation = "FR Angers 4487|22 Boulevard Gaston Birgé|49100|Angers|France|";
    const franceRow: LocationIdentityRow = {
      ...baseRow,
      id: "greenhouse_auto1_france",
      location: franceLocation,
      source_location: franceLocation,
      city: null,
      country: "France",
      country_code: "FR",
      country_flag: "🇫🇷",
    };
    const francePayload = planLocationRepair(franceRow);
    expect(francePayload).toMatchObject({
      city: "Angers",
      country: "France",
      country_code: "FR",
      country_flag: "🇫🇷",
    });
    expect(planLocationRepair({ ...franceRow, ...francePayload })).toBeNull();
  });

  it("keeps unresolved-country rows unresolved instead of fabricating Germany", () => {
    const location = "XK - Kosovo|M546+XVX|10030|Pristina|Kosovo|";
    const row: LocationIdentityRow = {
      ...baseRow,
      id: "greenhouse_auto1_kosovo",
      location,
      source_location: location,
      city: "XK - Kosovo",
      country: "Unknown",
      country_code: null,
      country_flag: "🌍",
    };
    expect(planLocationRepair(row)).toBeNull();
  });

  it("leaves non-city fields untouched for alias-only repairs", () => {
    const row: LocationIdentityRow = {
      ...baseRow,
      country: "Unknown",
      country_code: null,
      country_flag: "🌍",
    };
    expect(planLocationRepair(row)).toEqual({
      city: "Nürnberg",
      country: "Unknown",
      country_code: null,
      country_flag: "🌍",
    });
  });

  it("formats before/after repair samples for dry-run reporting", () => {
    const payload = planLocationRepair(baseRow);
    expect(payload).not.toBeNull();
    const sample = formatLocationRepairSample(baseRow, payload!);
    expect(sample).toContain(baseRow.id);
    expect(sample).toContain("Nuremberg (DE) -> Nürnberg (DE)");
    expect(sample).toContain(baseRow.location);
  });
});
