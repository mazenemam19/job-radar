import { describe, expect, it } from "vitest";
import { canonicalizeCityName, cityIdentityKey } from "../city-normalization";
import { normalizePostingLocation } from "../job-normalization";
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

describe("canonical city identity", () => {
  it.each([
    "Nuremberg",
    "nuremberg",
    "  NUREMBERG  ",
    "Nürnberg",
    "nürnberg",
    "NÜRNBERG",
    "Nurnberg",
    "Nuernberg",
  ])("normalizes %s to the same canonical city identity", (value) => {
    expect(canonicalizeCityName(value)).toBe("Nürnberg");
    expect(cityIdentityKey(value)).toBe(cityIdentityKey("Nürnberg"));
  });

  it("folds diacritics and whitespace for reviewed city aliases", () => {
    expect(canonicalizeCityName("Furth")).toBe("Fürth");
    expect(canonicalizeCityName("FÜRTH")).toBe("Fürth");
    expect(canonicalizeCityName("Muenchen")).toBe("Munich");
    expect(canonicalizeCityName("München")).toBe("Munich");
    expect(canonicalizeCityName("Köln")).toBe("Cologne");
    expect(canonicalizeCityName("Sao Paulo")).toBe("São Paulo");
    expect(canonicalizeCityName("Bangalore")).toBe("Bengaluru");
    expect(canonicalizeCityName("Wien")).toBe("Vienna");
    expect(canonicalizeCityName("Milano")).toBe("Milan");
    expect(canonicalizeCityName("Berlin")).toBe("Berlin");
    expect(canonicalizeCityName("Erlangen")).toBe("Erlangen");
    expect(canonicalizeCityName("  Bad   Kreuznach ")).toBe("Bad Kreuznach");
    expect(canonicalizeCityName("Somewhere Else")).toBe("Somewhere Else");
  });

  it("gives Nuremberg and Nürnberg the same posting country and city", () => {
    const english = normalizePostingLocation("Nuremberg, Germany");
    const german = normalizePostingLocation("Nürnberg, Deutschland");

    expect(english.city).toBe("Nürnberg");
    expect(german.city).toBe("Nürnberg");
    expect(english.countryCode).toBe("DE");
    expect(german.countryCode).toBe("DE");
    expect(english.city).toBe(german.city);
  });

  it("normalizes clean Fürth without turning a polluted label into a city", () => {
    const clean = normalizePostingLocation("Fürth, Germany");
    const ascii = normalizePostingLocation("Furth, Germany");
    const pollutedWithoutStructure = normalizePostingLocation("DE Fürth 320");

    expect(clean).toMatchObject({ city: "Fürth", countryCode: "DE", country: "Germany" });
    expect(ascii).toMatchObject({ city: "Fürth", countryCode: "DE", country: "Germany" });
    expect(pollutedWithoutStructure.city).not.toBe("Fürth");
    expect(pollutedWithoutStructure.countryCode).toBeNull();
  });
});

describe("structured Greenhouse location parsing", () => {
  it("extracts Fürth from the structured pipe location and preserves the raw fields", () => {
    const location = "DE Fürth 320|Hans-Vogel-Straße 125|90765|Fürth|Germany|Bavaria";
    expect(normalizePostingLocation(location)).toEqual({
      sourceLocation: location,
      city: "Fürth",
      country: "Germany",
      countryCode: "DE",
      countryFlag: "🇩🇪",
    });
  });

  it("uses the structured locality instead of region noise for known cities", () => {
    expect(
      normalizePostingLocation(
        "ES Vic 5190 SULTAN 2024|Carretera Sant Hipòlit, 65,|08500|Vic|Spain|Barcelona",
      ),
    ).toMatchObject({ city: "Vic", country: "Spain", countryCode: "ES" });
    expect(
      normalizePostingLocation(
        "IT Cassano d'Adda 3445 SULTAN 2025||20062|Cassano d'Adda|Italy|Milano",
      ),
    ).toMatchObject({ city: "Cassano d'Adda", country: "Italy", countryCode: "IT" });
    expect(
      normalizePostingLocation(
        "DE Workshop Hemau - 347|Nordhausstr. 1|93155|Hemau|Germany|Bavaria",
      ),
    ).toMatchObject({ city: "Hemau", country: "Germany", countryCode: "DE" });
  });

  it("keeps non-German structured locations non-German for a Germany-branded source", () => {
    const netherlands = "NL Arnhem 2013|Conradweg 24|6827BZ|Arnhem|Netherlands|";
    const france = "FR Angers 4487|22 Boulevard Gaston Birgé|49100|Angers|France|";

    const nlJob = processJobs([rawJob(netherlands)], germanyCompany, "global")[0];
    const frJob = processJobs([rawJob(france)], germanyCompany, "global")[0];

    expect(nlJob).toMatchObject({
      location: netherlands,
      sourceLocation: netherlands,
      city: "Arnhem",
      country: "Netherlands",
      countryCode: "NL",
      countryFlag: "🇳🇱",
    });
    expect(frJob).toMatchObject({
      location: france,
      sourceLocation: france,
      city: "Angers",
      country: "France",
      countryCode: "FR",
      countryFlag: "🇫🇷",
    });
  });

  it("preserves fallback behavior when structure is malformed, multi-location, or unresolved", () => {
    const fiveFields = "DE Celle 604 SULTAN | Wernerusstraße 29|29227|Celle|Lower Saxony";
    const unresolvedCountry = "XK - Kosovo|M546+XVX|10030|Pristina|Kosovo|";
    const invalidPostal = "DE Test 1|Street 1|not-a-postal|Fürth|Germany|Bavaria";
    const emptyLocality = "SK Bratislava 70051|Rybicna 40/c|831 06||Slovakia|Bratislavský kraj";

    const five = normalizePostingLocation(fiveFields);
    expect(five.sourceLocation).toBe(fiveFields);
    expect(five.countryCode).toBeNull();
    expect(five.city).not.toBe("Celle");

    const kosovo = normalizePostingLocation(unresolvedCountry);
    expect(kosovo.sourceLocation).toBe(unresolvedCountry);
    expect(kosovo.countryCode).toBeNull();
    expect(kosovo.country).toBe("Unknown");
    expect(kosovo.city).not.toBe("Pristina");

    const postal = normalizePostingLocation(invalidPostal);
    expect(postal.sourceLocation).toBe(invalidPostal);
    expect(postal.city).not.toBe("Fürth");

    expect(normalizePostingLocation(emptyLocality)).toMatchObject({
      city: null,
      countryCode: "SK",
    });
  });

  it("parses structured locations under all workplace arrangements without changing inference", () => {
    const location = "DE Fürth 320|Hans-Vogel-Straße 125|90765|Fürth|Germany|Bavaria";
    for (const [workplaceType, expected] of [
      [undefined, "unknown"],
      ["hybrid", "hybrid"],
      ["on_site", "on_site"],
      ["remote", "remote"],
    ] as const) {
      const job = processJobs(
        [{ ...rawJob(location), workplaceType }],
        germanyCompany,
        "global",
      )[0];
      expect(job.city).toBe("Fürth");
      expect(job.countryCode).toBe("DE");
      expect(job.workplaceType).toBe(expected);
    }
  });
});

describe("city identity review hardening", () => {
  it("keeps unknown distinct cities distinct while reviewed aliases resolve", () => {
    expect(cityIdentityKey("M\u00fcnster")).not.toBe(cityIdentityKey("Munster"));
  });

  it("resolves reviewed bare aliases to canonical city and country", () => {
    expect(normalizePostingLocation("Wien")).toMatchObject({ city: "Vienna", countryCode: "AT" });
    expect(normalizePostingLocation("Milano")).toMatchObject({ city: "Milan", countryCode: "IT" });
    expect(normalizePostingLocation("F\u00fcrth")).toMatchObject({
      city: "F\u00fcrth",
      countryCode: "DE",
    });
  });

  it("rejects malformed or multi-location pipe strings without inventing a city", () => {
    const invalidPostal = normalizePostingLocation(
      "DE Test 1|Street 1|not-a-postal|F\u00fcrth|Germany|Bavaria",
    );
    expect(invalidPostal.city).toBeNull();
    expect(invalidPostal.countryCode).toBe("DE");

    const multi = normalizePostingLocation(
      "DE F\u00fcrth 320|Street|90765|F\u00fcrth|Germany|Bavaria; DE Berlin 10115|St|10115|Berlin|Germany|Berlin",
    );
    expect(multi.city).toBeNull();
    expect(multi.countryCode).toBe("DE");
  });

  it("accepts letter-leading postcodes and city-state structured localities", () => {
    expect(
      normalizePostingLocation("GB Cambridge 123|High St|CB2 1TN|Cambridge|UK|"),
    ).toMatchObject({ city: "Cambridge", countryCode: "GB" });
    expect(
      normalizePostingLocation("CA Toronto 1|1 King St|M5V 2T6|Toronto|Canada|Ontario"),
    ).toMatchObject({ city: "Toronto", countryCode: "CA" });
    expect(
      normalizePostingLocation("SG Singapore 10|1 Road|123456|Singapore|Singapore|"),
    ).toMatchObject({ city: "Singapore", countryCode: "SG" });
    expect(normalizePostingLocation("MC Monaco 1|1 Road|98000|Monaco|Monaco|")).toMatchObject({
      city: "Monaco",
      countryCode: "MC",
    });
  });
});
