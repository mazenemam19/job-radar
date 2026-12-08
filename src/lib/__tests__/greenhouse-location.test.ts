import { afterEach, describe, expect, it, vi } from "vitest";
import type { ATSConfig } from "@/types";

const company: ATSConfig = {
  name: "Acme",
  slug: "acme",
  country: "FR",
  countryFlag: "🇫🇷",
  ats: "greenhouse",
};

describe("fetchGreenhouse location normalization", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("preserves a Remote office as a remote Germany posting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () =>
          JSON.stringify({
            jobs: [
              {
                id: 1,
                title: "Frontend Engineer",
                location: { name: "Germany" },
                offices: [{ name: "Remote", location: null }],
                absolute_url: "https://boards.greenhouse.io/acme/jobs/1",
                updated_at: "2026-11-07T00:00:00Z",
                content: "<p>React and TypeScript</p>",
              },
            ],
          }),
      }),
    );

    const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
    const result = await fetchGreenhouse(company, "local");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Germany",
      countryCode: "DE",
      countryFlag: "🇩🇪",
      workplaceType: "remote",
      mode: "global",
      isRemote: true,
    });
  });

  it("prioritizes a posting location over a non-geographic board office", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () =>
          JSON.stringify({
            jobs: [
              {
                id: 2,
                title: "Frontend Engineer (Intern)",
                location: { name: "Bremen, Germany" },
                offices: [{ name: "Constructor TECH", location: null }],
                absolute_url: "https://boards.greenhouse.io/acme/jobs/2",
                updated_at: "2026-11-07T00:00:00Z",
                content: "<p>React and TypeScript</p>",
              },
            ],
          }),
      }),
    );

    const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
    const result = await fetchGreenhouse(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Bremen, Germany",
      city: "Bremen",
      country: "Germany",
      countryCode: "DE",
    });
  });

  it("falls back to office names when the board location is arrangement-only", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () =>
          JSON.stringify({
            jobs: [
              {
                id: 3,
                title: "Software Engineer Intern (2027)",
                location: { name: "In-Office" },
                offices: [{ name: "Lisbon, Portugal", location: "Lisboa, Lisboa, Portugal" }],
                absolute_url: "https://boards.greenhouse.io/acme/jobs/3",
                updated_at: "2026-11-07T00:00:00Z",
                content: "<p>React and TypeScript</p>",
              },
            ],
          }),
      }),
    );

    const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
    const result = await fetchGreenhouse(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Lisbon, Portugal",
      city: "Lisbon",
      country: "Portugal",
      countryCode: "PT",
    });
  });

  it("falls back to office names when the board location is a placeholder", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () =>
          JSON.stringify({
            jobs: [
              {
                id: 4,
                title: "Frontend Engineer, Payments & Risk",
                location: { name: "N/A" },
                offices: [{ name: "US", location: null }],
                absolute_url: "https://boards.greenhouse.io/acme/jobs/4",
                updated_at: "2026-11-07T00:00:00Z",
                content: "<p>React and TypeScript</p>",
              },
            ],
          }),
      }),
    );

    const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
    const result = await fetchGreenhouse(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "US",
      countryCode: "US",
    });
  });

  it("keeps the Remote fallback when arrangement-only names are all that exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () =>
          JSON.stringify({
            jobs: [
              {
                id: 5,
                title: "Distributed Engineer",
                location: { name: "Hybrid" },
                offices: [{ name: "Remote", location: null }],
                absolute_url: "https://boards.greenhouse.io/acme/jobs/5",
                updated_at: "2026-11-07T00:00:00Z",
                content: "<p>React and TypeScript</p>",
              },
            ],
          }),
      }),
    );

    const { fetchGreenhouse } = await import("../sources/ats/greenhouse");
    const result = await fetchGreenhouse(company, "global");

    expect(result.ok).toBe(true);
    expect(result.jobs[0]).toMatchObject({
      location: "Remote",
      workplaceType: "remote",
      isRemote: true,
    });
  });
});
