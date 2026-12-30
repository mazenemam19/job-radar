import { describe, expect, it } from "vitest";
import { processJobs } from "../sources/ats-utils";
import {
  extractLanguageClues,
  inferEmploymentTypes,
  inferWorkplaceType,
  normalizePostingLocation,
} from "../job-normalization";
import type { ATSRawInput, BaseCompany } from "@/types/api";

const company: BaseCompany = {
  name: "Acme",
  country: "Egypt",
  countryFlag: "🇪🇬",
  city: "Cairo",
};

function rawJob(location: string): ATSRawInput {
  return {
    id: "1",
    title: "Frontend Engineer",
    location,
    url: "https://example.com/job/1",
    postedAt: "2026-07-01T00:00:00.000Z",
    description: "",
  };
}

describe("posting location normalization", () => {
  it.each([
    ["Erlangen, Germany", "DE", "Erlangen"],
    ["Nürnberg, Deutschland", "DE", "Nürnberg"],
    ["Nuremberg, DE", "DE", "Nuremberg"],
    ["Cairo, Egypt", "EG", "Cairo"],
    ["Tokyo, Japan", "JP", "Tokyo"],
    ["Tokyo, JP", "JP", "Tokyo"],
    ["Johannesburg, South Africa", "ZA", "Johannesburg"],
    ["Gibraltar", "GI", null],
    ["Mexico City, Mexico", "MX", "Mexico City"],
    ["Buenos Aires, Argentina", "AR", "Buenos Aires"],
    ["São Paulo, Brazil", "BR", "São Paulo"],
    ["Mumbai, India", "IN", "Mumbai"],
    ["Jakarta, Indonesia", "ID", "Jakarta"],
    ["Paris, FR", "FR", "Paris"],
    ["Sofia, Bulgaria", "BG", "Sofia"],
    ["London Office", "GB", "London"],
    ["Office - San Francisco", "US", "San Francisco"],
    ["Remote - New York", "US", "New York"],
    ["Remote - California", "US", null],
    ["Office-Manila, Philippines", "PH", "Manila"],
    // --- issue #130: expanded ISO country + city coverage ---
    ["Greece", "GR", null],
    ["Athens, Greece", "GR", "Athens"],
    ["Colombia", "CO", null],
    ["Remote - Colombia", "CO", null],
    ["Costa Rica", "CR", null],
    ["Tampere", "FI", "Tampere"],
    ["Jeddah", "SA", "Jeddah"],
    ["NYC-Privy", "US", "New York"],
    ["Istanbul, Turkey", "TR", "Istanbul"],
    ["Kyiv, Ukraine", "UA", "Kyiv"],
    ["Seoul, South Korea", "KR", "Seoul"],
    ["Atlanta, Georgia", "US", "Atlanta"],
    ["Remote - US", "US", null],
    ["London, UK", "GB", "London"],
    // --- state-collision cities resolve via the city map, not the bare token ---
    ["Chicago, IL", "US", "Chicago"],
    ["Boston, MA", "US", "Boston"],
    ["Phoenix, AZ", "US", "Phoenix"],
    ["Nashville, TN", "US", "Nashville"],
    ["Minneapolis, MN", "US", "Minneapolis"],
    ["Sacramento, CA", "US", "Sacramento"],
    ["Indianapolis, IN", "US", "Indianapolis"],
    ["Baltimore, MD", "US", "Baltimore"],
    // --- additional ISO coverage ---
    ["Antigua and Barbuda", "AG", null],
    ["American Samoa", "AS", null],
    ["Hong Kong", "HK", null],
    ["Macau", "MO", null],
    ["Guam", "GU", null],
    ["Benin City", "NG", "Benin City"],
    // --- city/alias gaps exposed by the #130 backfill data ---
    ["Toronto", "CA", "Toronto"],
    ["Toronto, ON, CA", "CA", "Toronto"],
    ["Shibuya", "JP", "Shibuya"],
    ["Koto City", "JP", "Koto City"],
    ["6th of October City", "EG", "6th of October City"],
    ["Maadi", "EG", "Maadi"],
    ["Medellín", "CO", "Medellín"],
    ["Remote - Texas", "US", null],
    ["Remote - Illinois", "US", null],
    ["U.S. (Remote)", "US", null],
    ["US-PERM", "US", null],
    ["US-Remote", "US", null],
    ["Maryland HQ", "US", null],
    ["Nantes, France", "FR", "Nantes"],
    ["Sydney", "AU", "Sydney"],
    ["Poznań", "PL", "Poznań"],
  ])("normalizes %s", (location, countryCode, city) => {
    const result = normalizePostingLocation(location);
    expect(result.countryCode).toBe(countryCode);
    expect(result.city).toBe(city);
    expect(result.sourceLocation).toBe(location);
  });

  it("derives a flag for codes without a literal COUNTRY_FLAGS entry", () => {
    expect(normalizePostingLocation("Greece").countryFlag).toBe("🇬🇷");
    expect(normalizePostingLocation("Colombia").countryFlag).toBe("🇨🇴");
  });

  it("keeps bare two-letter tokens that collide with US states unresolved", () => {
    expect(normalizePostingLocation("Savannah, GA").countryCode).toBeNull();
    expect(normalizePostingLocation("Wilmington, DE").countryCode).toBeNull();
    expect(normalizePostingLocation("Billings, MT").countryCode).toBeNull();
    const remoteIn = normalizePostingLocation("Remote - IN");
    expect(remoteIn.countryCode).toBeNull();
    expect(remoteIn.city).toBeNull();
  });

  it("keeps arrangement-only and placeholder locations unresolved", () => {
    expect(normalizePostingLocation("In-Office").countryCode).toBeNull();
    expect(normalizePostingLocation("Hybrid").countryCode).toBeNull();
    expect(normalizePostingLocation("N/A").countryCode).toBeNull();
  });

  it("does not convert regional labels into a country", () => {
    expect(normalizePostingLocation("EMEA").countryCode).toBeNull();
    expect(normalizePostingLocation("Global").countryCode).toBeNull();
  });

  it("does not treat timezone windows as a city", () => {
    for (const location of ["Time zone: CET (+/- 3 hours)", "CET (+/- 3 hours)"]) {
      const result = normalizePostingLocation(location);
      expect(result.city).toBeNull();
      expect(result.countryCode).toBeNull();
    }
  });

  it("never pins a region name as the city of a multi-region listing", () => {
    const multi = normalizePostingLocation("Europe, EMEA, Germany, European timezones");
    expect(multi.countryCode).toBe("DE");
    expect(multi.city).toBeNull();
    expect(normalizePostingLocation("Europe").city).toBeNull();
  });

  it("uses an explicit title country only when the ATS location is regional", () => {
    expect(normalizePostingLocation("EMEA", "Frontend Engineer — Germany").countryCode).toBe("DE");
    expect(normalizePostingLocation("San Francisco", "Germany Account Manager").countryCode).toBe(
      "US",
    );
  });

  it("keeps unknown locations uncertain instead of substituting the company city", () => {
    const result = processJobs([rawJob("Somewhere Else")], company, "local")[0];
    expect(result.location).toBe("Somewhere Else");
    expect(result.city).toBe("Somewhere Else");
    expect(result.countryCode).toBeNull();
    expect(result.country).toBe("Unknown");
  });

  it("preserves a Germany posting location in local fetch mode", () => {
    const result = processJobs([rawJob("Erlangen, Germany")], company, "local")[0];
    expect(result.location).toBe("Erlangen, Germany");
    expect(result.countryCode).toBe("DE");
    expect(result.city).toBe("Erlangen");
  });
});

describe("posting attributes", () => {
  it("detects German and English language clues with source evidence", () => {
    expect(extractLanguageClues("German is required. English is our team language.")).toEqual({
      requirements: ["German", "English"],
      evidence: "German is required.",
    });
  });

  it("recognizes common German employment categories", () => {
    expect(inferEmploymentTypes(undefined, "Werkstudent Frontend Developer")).toContain(
      "working_student",
    );
    expect(inferEmploymentTypes("Contract")).toContain("contract");
    expect(inferEmploymentTypes("Contractor")).toContain("contract");
    expect(inferEmploymentTypes("Teilzeit or Vollzeit")).toEqual(["part_time", "full_time"]);
  });

  it("infers working-student labels from provider metadata or title, not body boilerplate", () => {
    expect(
      inferEmploymentTypes(undefined, "Werkstudentenstelle Data", "Support the team."),
    ).toEqual(["working_student"]);
    expect(inferEmploymentTypes("Working Student", "Software Engineer", "Build apps.")).toEqual([
      "working_student",
    ]);
    expect(
      inferEmploymentTypes(
        undefined,
        "(Junior) Embedded Software Engineer",
        "First practical experience from internships, a working student job, your thesis or hobby projects.",
      ),
    ).toEqual([]);
    expect(
      inferEmploymentTypes(
        undefined,
        "Junior Frontend Developer",
        "Work with working students on the team.",
      ),
    ).toEqual([]);
  });

  it("retains unknown workplace type when the source is inconclusive", () => {
    expect(inferWorkplaceType("Erlangen, Germany", "Engineer", "Some responsibilities.")).toBe(
      "unknown",
    );
    expect(inferWorkplaceType("Remote, Germany", "Engineer", "")).toBe("remote");
    expect(inferWorkplaceType("Remote, Germany", "Engineer", "", "remote")).toBe("remote");
    expect(inferWorkplaceType("Berlin, Germany", "Engineer", "Hybrid work model.")).toBe("hybrid");
  });
});
