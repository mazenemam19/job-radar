import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { formatJobLocation, formatRelativeDate, formatPostedLabel } from "../job-display";

const NOW = new Date("2025-06-01T12:00:00Z").getTime();

describe("formatRelativeDate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'Unknown' for an unparseable date", () => {
    expect(formatRelativeDate("not-a-date")).toBe("Unknown");
  });

  it("returns 'Today' for the current moment", () => {
    expect(formatRelativeDate(new Date(NOW).toISOString())).toBe("Today");
  });

  it("returns 'Yesterday' for 1 day ago", () => {
    expect(formatRelativeDate(new Date(NOW - 86_400_000).toISOString())).toBe("Yesterday");
  });

  it("returns '<n>d ago' under a week", () => {
    expect(formatRelativeDate(new Date(NOW - 3 * 86_400_000).toISOString())).toBe("3d ago");
  });

  it("returns '<n>w ago' under a month", () => {
    expect(formatRelativeDate(new Date(NOW - 14 * 86_400_000).toISOString())).toBe("2w ago");
  });

  it("returns '<n>mo ago' at 30+ days", () => {
    expect(formatRelativeDate(new Date(NOW - 60 * 86_400_000).toISOString())).toBe("2mo ago");
  });
});

describe("formatPostedLabel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses formatRelativeDate on posted_at when the date is known", () => {
    const job = {
      date_unknown: false,
      fetched_at: new Date(NOW).toISOString(),
      posted_at: new Date(NOW - 86_400_000).toISOString(),
    };
    expect(formatPostedLabel(job)).toBe("Yesterday");
  });

  it("falls back to an approximate fetched_at age when date is unknown", () => {
    const job = {
      date_unknown: true,
      fetched_at: new Date(NOW - 5 * 86_400_000).toISOString(),
      posted_at: new Date(NOW).toISOString(),
    };
    expect(formatPostedLabel(job)).toBe("~5d ago (date unknown)");
  });
});

describe("formatJobLocation", () => {
  it("uses posting evidence instead of a stale company-derived flag", () => {
    expect(
      formatJobLocation({
        title: "Senior Software Engineer",
        location: "Berlin, Germany",
        source_location: "Berlin, Germany",
      }),
    ).toBe("🇩🇪 Berlin, Germany");
  });

  it("recognizes a concrete US location even if legacy fields were global", () => {
    expect(
      formatJobLocation({
        title: "Frontend Engineer",
        location: "Mountain View, California",
        source_location: "Mountain View, California",
      }),
    ).toBe("🇺🇸 Mountain View, California");
  });

  it("does not invent a country when the ATS omitted the location", () => {
    expect(
      formatJobLocation({ title: "Frontend Engineer", location: "", source_location: "" }),
    ).toBe("🌍 Location not specified");
  });

  it("renders arrangement-only and placeholder locations as 'Location not specified'", () => {
    for (const location of [
      "Hybrid",
      "In-Office",
      "Remote",
      "Distributed",
      "N/A",
      "Any Office or Remote",
      "Unknown location",
      "Distributed; Hybrid",
      "LOCATION",
    ]) {
      expect(formatJobLocation({ title: "Engineer", location, source_location: location })).toBe(
        "🌍 Location not specified",
      );
    }
  });

  it("keeps region strings that carry more than an arrangement word", () => {
    expect(
      formatJobLocation({
        title: "Engineer",
        location: "Remote EMEA",
        source_location: "Remote EMEA",
      }),
    ).toBe("🌍 Remote EMEA");
  });

  it("keeps non-Latin place names", () => {
    expect(
      formatJobLocation({ title: "Engineer", location: "東京", source_location: "東京" }),
    ).toBe("🌍 東京");
    expect(
      formatJobLocation({ title: "Engineer", location: "Москва", source_location: "Москва" }),
    ).toBe("🌍 Москва");
  });
});
