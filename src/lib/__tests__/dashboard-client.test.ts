import { describe, it, expect } from "vitest";
import { computeModeCounts, filterJobsByMode, tabLabels } from "../dashboard-client";
import type { ScoredJob, SearchLocationPreference } from "../types";

function job(id: string, mode: "local" | "global", countryCode?: string | null): ScoredJob {
  return { id, mode, country_code: countryCode ?? null } as ScoredJob;
}

function location(countryCode: string, countryName: string): SearchLocationPreference {
  return {
    country_code: countryCode,
    country_name: countryName,
    cities: [],
    country_wide: false,
    remote_countrywide: false,
  };
}

describe("computeModeCounts", () => {
  it("tallies jobs per mode", () => {
    const jobs = [job("1", "local"), job("2", "local"), job("3", "global")];
    expect(computeModeCounts(jobs)).toEqual({ local: 2, global: 1 });
  });

  it("returns an empty object for an empty feed", () => {
    expect(computeModeCounts([])).toEqual({});
  });

  it("partitions by target country when the user has targets", () => {
    const jobs = [
      job("1", "global", "DE"),
      job("2", "global", "de"),
      job("3", "global", "FR"),
      job("4", "local", null),
    ];
    const counts = computeModeCounts(jobs, { targetCountryCodes: ["DE"] });
    expect(counts).toEqual({ local: 2, global: 2 });
  });

  it("falls back to mode tallying when targets are empty", () => {
    const jobs = [job("1", "local", "DE"), job("2", "global", "DE")];
    expect(computeModeCounts(jobs, { targetCountryCodes: [] })).toEqual({ local: 1, global: 1 });
  });
});

describe("filterJobsByMode", () => {
  const jobs = [job("1", "local"), job("2", "local"), job("3", "global")];

  it("returns every job when the mode is 'all'", () => {
    expect(filterJobsByMode(jobs, "all")).toEqual(jobs);
  });

  it("returns only jobs matching the given mode", () => {
    expect(filterJobsByMode(jobs, "global")).toEqual([job("3", "global")]);
  });

  it("returns an empty array when no job matches the mode", () => {
    expect(filterJobsByMode([job("1", "local")], "global")).toEqual([]);
  });

  it("groups by target country regardless of the legacy fetch mode", () => {
    const grouped = [
      job("1", "global", "DE"),
      job("2", "local", "FR"),
      job("3", "global", "DE"),
      job("4", "local", null),
    ];
    const grouping = { targetCountryCodes: ["DE"] };
    expect(filterJobsByMode(grouped, "local", grouping)).toEqual([
      job("1", "global", "DE"),
      job("3", "global", "DE"),
    ]);
    expect(filterJobsByMode(grouped, "global", grouping)).toEqual([
      job("2", "local", "FR"),
      job("4", "local", null),
    ]);
  });

  it("matches target country codes case-insensitively", () => {
    const grouped = [job("1", "global", "de"), job("2", "global", "FR")];
    expect(filterJobsByMode(grouped, "local", { targetCountryCodes: ["DE"] })).toEqual([
      job("1", "global", "de"),
    ]);
  });

  it("keeps the legacy mode filter when targets are empty", () => {
    expect(filterJobsByMode(jobs, "local", { targetCountryCodes: [] })).toEqual([
      job("1", "local"),
      job("2", "local"),
    ]);
  });
});

describe("tabLabels", () => {
  const translate = (key: string) =>
    ({
      "dashboard.tab.regional": "Regional",
      "dashboard.tab.worldwide": "Worldwide",
      "dashboard.tab.elsewhere": "Elsewhere",
      "dashboard.tab.local": "Local",
    })[key] ?? key;

  it("uses the mode-badge wording without target countries", () => {
    expect(tabLabels([], translate)).toEqual({ local: "Regional", global: "Worldwide" });
  });

  it("names a single target country with its flag", () => {
    expect(tabLabels([location("DE", "Germany")], translate)).toEqual({
      local: "🇩🇪 Germany",
      global: "Elsewhere",
    });
  });

  it("falls back to a neutral local label for unknown codes", () => {
    expect(tabLabels([location("ZZ", "Nowhere")], translate)).toEqual({
      local: "Nowhere",
      global: "Elsewhere",
    });
  });

  it("uses a generic local label for multiple target countries", () => {
    expect(tabLabels([location("DE", "Germany"), location("FR", "France")], translate)).toEqual({
      local: "Local",
      global: "Elsewhere",
    });
  });
});
