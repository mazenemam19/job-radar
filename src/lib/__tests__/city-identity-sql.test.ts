import { describe, expect, it } from "vitest";
import { normalizePostingLocation } from "../job-normalization";
import { normalizeSearchProfile } from "../search-profile";
import { explainSearchProfileMatch } from "../search-profile-match";
import { processJobs } from "../sources/ats-utils";
import type { ATSRawInput, BaseCompany } from "@/types/api";

const germanyCompany: BaseCompany = {
  name: "AUTO1 Group",
  country: "Germany",
  countryFlag: "🇩🇪",
  city: "Berlin",
};

function rawJob(location: string): ATSRawInput {
  return {
    id: "greenhouse_de_auto1group_1",
    title: "Frontend Engineer",
    location,
    url: "https://example.com/job/1",
    postedAt: "2026-07-01T00:00:00.000Z",
    description: "",
  };
}

function normalizeSqlCountryCode(code: string | null): string | null {
  if (!code) return null;
  const upper = code.toUpperCase();
  return upper === "UK" ? "GB" : upper;
}

function passesSqlLocationStage(
  job: { country_code: string | null; city: string | null; workplace_type: string },
  locations: Array<{
    country_code: string;
    cities: string[];
    country_wide: boolean;
    remote_countrywide: boolean;
  }>,
): boolean {
  if (locations.length === 0 || job.country_code === null) return true;
  const jobCode = normalizeSqlCountryCode(job.country_code);
  return locations.some((preferred) => {
    if (normalizeSqlCountryCode(preferred.country_code) !== jobCode) return false;
    if (job.city === null) return true;
    if (
      preferred.cities.some(
        (preferredCity) => preferredCity.trim().toLowerCase() === job.city!.trim().toLowerCase(),
      )
    ) {
      return true;
    }
    if (job.workplace_type === "remote" && preferred.remote_countrywide) return true;
    return (
      (job.workplace_type === "on_site" || job.workplace_type === "hybrid") &&
      preferred.country_wide
    );
  });
}

function passesSqlWorkplaceStage(job: { workplace_type: string }, workplaceTypes: string[]) {
  return (
    workplaceTypes.length === 0 ||
    job.workplace_type === "unknown" ||
    workplaceTypes.includes(job.workplace_type)
  );
}

describe("saved profile normalization and SQL location semantics", () => {
  it("normalizes Nuremberg and Nürnberg saved profiles to the same identity", () => {
    const normalized = normalizeSearchProfile({
      locations: [
        {
          country_code: "DE",
          country_name: "Germany",
          cities: ["Nuremberg", "Nürnberg", " nuremberg "],
          country_wide: false,
          remote_countrywide: true,
        },
      ],
      workplace_types: ["on_site", "hybrid", "remote"],
      employment_types: [],
    });

    expect(normalized?.locations[0].cities).toEqual(["Nürnberg"]);
  });

  it("matches both normalized postings against the same saved profile under SQL semantics", () => {
    const profile = normalizeSearchProfile({
      locations: [
        {
          country_code: "DE",
          country_name: "Germany",
          cities: ["Nuremberg"],
          country_wide: false,
          remote_countrywide: false,
        },
      ],
      workplace_types: ["on_site", "hybrid", "remote"],
      employment_types: [],
    });
    expect(profile).not.toBeNull();

    for (const rawLocation of ["Nuremberg, Germany", "Nürnberg, Germany"]) {
      const normalized = normalizePostingLocation(rawLocation);
      for (const workplace of ["on_site", "hybrid", "remote", "unknown"]) {
        const job = {
          country_code: normalized.countryCode,
          city: normalized.city,
          workplace_type: workplace,
        };
        expect(passesSqlLocationStage(job, profile!.locations)).toBe(true);
        expect(passesSqlWorkplaceStage(job, profile!.workplace_types)).toBe(true);
      }
    }
  });

  it("keeps country-wide on-site/hybrid and remote semantics and unknown-workplace exclusion", () => {
    const location = (countryWide: boolean, remoteCountrywide: boolean) => [
      {
        country_code: "DE",
        cities: ["Erlangen"],
        country_wide: countryWide,
        remote_countrywide: remoteCountrywide,
      },
    ];
    const berlin = (workplace_type: string) => ({
      country_code: "DE",
      city: "Berlin",
      workplace_type,
    });

    expect(passesSqlLocationStage(berlin("on_site"), location(true, false))).toBe(true);
    expect(passesSqlLocationStage(berlin("hybrid"), location(true, false))).toBe(true);
    expect(passesSqlLocationStage(berlin("remote"), location(true, false))).toBe(false);
    expect(passesSqlLocationStage(berlin("unknown"), location(true, false))).toBe(false);
    expect(passesSqlLocationStage(berlin("remote"), location(false, true))).toBe(true);
    expect(passesSqlLocationStage(berlin("on_site"), location(false, true))).toBe(false);
    expect(passesSqlLocationStage(berlin("hybrid"), location(false, true))).toBe(false);
    expect(passesSqlLocationStage(berlin("unknown"), location(false, true))).toBe(false);
    expect(passesSqlLocationStage(berlin("unknown"), location(false, false))).toBe(false);
  });

  it("preserves unresolved-country review and never substitutes a source country", () => {
    const job = processJobs([rawJob("Somewhere Else")], germanyCompany, "global")[0];
    expect(job.countryCode).toBeNull();
    expect(job.country).toBe("Unknown");

    const profile = normalizeSearchProfile({
      locations: [
        {
          country_code: "DE",
          country_name: "Germany",
          cities: ["Nürnberg"],
          country_wide: false,
          remote_countrywide: false,
        },
      ],
      workplace_types: ["on_site", "hybrid", "remote"],
      employment_types: [],
    });
    expect(profile).not.toBeNull();
    const jobWithSourceCountry = {
      country_code: job.countryCode ?? null,
      city: job.city ?? null,
      workplace_type: job.workplaceType ?? "unknown",
      employment_types: job.employmentTypes ?? [],
      source_country_code: "DE",
    };
    expect(passesSqlLocationStage(jobWithSourceCountry, profile!.locations)).toBe(true);
    expect(explainSearchProfileMatch(jobWithSourceCountry, profile!)).toEqual({
      reasons: [],
      uncertainties: [
        "The posting country could not be identified",
        "The workplace arrangement is unclear",
        "The employment type is unclear",
      ],
    });
  });

  it("matches saved alias spellings in the dashboard match explanation", () => {
    const profile = normalizeSearchProfile({
      locations: [
        {
          country_code: "DE",
          country_name: "Germany",
          cities: ["Nuremberg"],
          country_wide: false,
          remote_countrywide: true,
        },
      ],
      workplace_types: ["on_site"],
      employment_types: ["full_time"],
    });
    expect(
      explainSearchProfileMatch(
        {
          country_code: "DE",
          city: normalizePostingLocation("Nürnberg, Germany").city,
          workplace_type: "on_site",
          employment_types: ["full_time"],
        },
        profile!,
      ).reasons,
    ).toEqual(["Nürnberg, Germany", "On-site", "Full-time"]);
  });
});
