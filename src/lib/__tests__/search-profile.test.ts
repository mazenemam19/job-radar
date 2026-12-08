import { describe, expect, it } from "vitest";
import {
  EMPTY_SEARCH_PROFILE,
  GERMANY_PILOT_SEARCH_PROFILE,
  normalizeSearchProfile,
} from "../search-profile";

describe("normalizeSearchProfile", () => {
  it("returns an isolated empty profile for the non-country-specific default", () => {
    const normalized = normalizeSearchProfile(EMPTY_SEARCH_PROFILE);

    expect(normalized).toEqual(EMPTY_SEARCH_PROFILE);
    expect(normalized).not.toBe(EMPTY_SEARCH_PROFILE);
  });

  it("normalizes a country code and duplicate cities", () => {
    const normalized = normalizeSearchProfile({
      locations: [
        {
          country_code: "de",
          country_name: " Germany ",
          cities: ["Erlangen", " erlangen ", "Nürnberg"],
          country_wide: false,
          remote_countrywide: true,
        },
      ],
      workplace_types: ["hybrid", "remote", "remote"],
      employment_types: ["working_student", "part_time"],
    });

    expect(normalized).toEqual({
      locations: [
        {
          country_code: "DE",
          country_name: "Germany",
          cities: ["Erlangen", "Nürnberg"],
          country_wide: false,
          remote_countrywide: true,
        },
      ],
      workplace_types: ["hybrid", "remote"],
      employment_types: ["working_student", "part_time"],
      source_country_exclusions: [],
    });
  });

  it("defaults missing source country exclusions to an empty allow-all list", () => {
    const normalized = normalizeSearchProfile({
      locations: [],
      workplace_types: [],
      employment_types: [],
    });

    expect(normalized).toEqual({
      locations: [],
      workplace_types: [],
      employment_types: [],
      source_country_exclusions: [],
    });
  });

  it("normalizes the unofficial UK profile code to GB", () => {
    const normalized = normalizeSearchProfile({
      ...EMPTY_SEARCH_PROFILE,
      locations: [
        {
          country_code: "uk",
          country_name: "UK",
          cities: [],
          country_wide: true,
          remote_countrywide: true,
        },
      ],
    });

    expect(normalized?.locations[0].country_code).toBe("GB");
  });

  it("uppercases and dedupes source country exclusion codes", () => {
    const normalized = normalizeSearchProfile({
      ...EMPTY_SEARCH_PROFILE,
      source_country_exclusions: ["eg", "EG", " us ", "US"],
    });

    expect(normalized?.source_country_exclusions).toEqual(["EG", "US"]);
  });

  it("rejects malformed source country exclusions", () => {
    expect(
      normalizeSearchProfile({ ...EMPTY_SEARCH_PROFILE, source_country_exclusions: "EG" }),
    ).toBeNull();
    expect(
      normalizeSearchProfile({ ...EMPTY_SEARCH_PROFILE, source_country_exclusions: ["Germany"] }),
    ).toBeNull();
    expect(
      normalizeSearchProfile({
        ...EMPTY_SEARCH_PROFILE,
        source_country_exclusions: Array.from(
          { length: 51 },
          (_, i) => `x${String(i).padStart(2, "0")}`,
        ),
      }),
    ).toBeNull();
  });

  it("treats an explicitly null exclusion list like a missing one", () => {
    const normalized = normalizeSearchProfile({
      ...EMPTY_SEARCH_PROFILE,
      source_country_exclusions: null,
    });

    expect(normalized).toEqual({
      locations: [],
      workplace_types: [],
      employment_types: [],
      source_country_exclusions: [],
    });
  });

  it("rejects malformed countries and unsupported job categories", () => {
    const invalidCountry = normalizeSearchProfile({
      ...EMPTY_SEARCH_PROFILE,
      locations: [
        {
          country_code: "Germany",
          country_name: "Germany",
          cities: [],
          country_wide: false,
          remote_countrywide: false,
        },
      ],
    });
    const invalidType = normalizeSearchProfile({
      ...EMPTY_SEARCH_PROFILE,
      employment_types: ["unknown-type"],
    });

    expect(invalidCountry).toBeNull();
    expect(invalidType).toBeNull();
  });

  it("keeps the Germany pilot data separate from the empty global profile", () => {
    expect(GERMANY_PILOT_SEARCH_PROFILE).toMatchObject({
      locations: [
        {
          country_code: "DE",
          country_name: "Germany",
          cities: ["Buckenhof", "Erlangen", "Nürnberg"],
          country_wide: false,
          remote_countrywide: true,
        },
      ],
      workplace_types: ["on_site", "hybrid", "remote"],
    });
    expect(EMPTY_SEARCH_PROFILE).toEqual({
      locations: [],
      workplace_types: [],
      employment_types: [],
      source_country_exclusions: [],
    });
  });
});
