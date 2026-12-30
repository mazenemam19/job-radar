import { describe, expect, it } from "vitest";
import {
  RAW_JOB_CONTENT_HASH_VERSION,
  computeRawJobContentHash,
  rawJobContentFingerprint,
} from "../cron/raw-job-lineage";
import type { RawJob } from "../types";

function makeRawJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    id: "greenhouse_123",
    title: "Senior Frontend Engineer",
    company: "Test Corp",
    location: "Berlin, Germany",
    country: "Germany",
    country_flag: "🇩🇪",
    url: "https://example.com/jobs/123?utm_source=board",
    description: "React TypeScript hybrid role",
    posted_at: "2026-01-01T10:00:00.000Z",
    fetched_at: "2026-01-02T10:00:00.000Z",
    date_unknown: false,
    is_remote: false,
    salary: "€80k",
    mode: "global",
    visa_sponsorship: false,
    source_name: "Test Corp",
    ats_type: "greenhouse",
    created_at: "2026-01-02T10:00:00.000Z",
    country_code: "DE",
    city: "Berlin",
    source_location: "Berlin, Germany",
    workplace_type: "hybrid",
    employment_types: ["full_time"],
    work_authorization_status: "sponsorship_available",
    work_authorization_evidence: "We sponsor visas.",
    language_requirements: ["English", "German"],
    language_evidence: "English is our working language.",
    source_country_code: "DE",
    ...overrides,
  };
}

describe("computeRawJobContentHash", () => {
  it("is deterministic sha256 hex and includes the hash schema version", () => {
    const job = makeRawJob();
    const hash = computeRawJobContentHash(job);
    expect(hash).toMatch(new RegExp(`^v${RAW_JOB_CONTENT_HASH_VERSION}:[0-9a-f]{64}$`));
    expect(computeRawJobContentHash(makeRawJob())).toBe(hash);
    expect(rawJobContentFingerprint(job).hash_version).toBe(RAW_JOB_CONTENT_HASH_VERSION);
  });

  it("ignores observation timestamps, run metadata, ids and pipeline fields", () => {
    const base = computeRawJobContentHash(makeRawJob());
    const observedLater = makeRawJob({
      id: "greenhouse_different_id",
      fetched_at: "2026-02-01T00:00:00.000Z",
      created_at: "2026-02-01T00:00:00.000Z",
      mode: "local",
      source_name: "Another label",
      ats_type: "lever",
      country_flag: "🏳️",
    });

    expect(computeRawJobContentHash(observedLater)).toBe(base);
  });

  it("ignores date-unknown fallback timestamps entirely", () => {
    const first = makeRawJob({
      date_unknown: true,
      posted_at: "2026-01-03T00:00:00.000Z",
      fetched_at: "2026-01-03T00:00:00.000Z",
    });
    const second = makeRawJob({
      date_unknown: true,
      posted_at: "2026-02-03T00:00:00.000Z",
      fetched_at: "2026-02-03T00:00:00.000Z",
    });

    expect(computeRawJobContentHash(second)).toBe(computeRawJobContentHash(first));
    expect(rawJobContentFingerprint(first).posted_at).toBeNull();
  });

  it("hashes trustworthy posting dates in canonical instant form", () => {
    const utc = makeRawJob({ posted_at: "2026-01-01T10:00:00.000Z" });
    const offset = makeRawJob({ posted_at: "2026-01-01T12:00:00.000+02:00" });
    const later = makeRawJob({ posted_at: "2026-01-02T10:00:00.000Z" });

    expect(computeRawJobContentHash(offset)).toBe(computeRawJobContentHash(utc));
    expect(computeRawJobContentHash(later)).not.toBe(computeRawJobContentHash(utc));
  });

  it("hashes the resolved work-authorization default and prefixes the hash version", () => {
    const implicit = makeRawJob({ visa_sponsorship: true, work_authorization_status: undefined });
    const explicit = makeRawJob({
      visa_sponsorship: true,
      work_authorization_status: "sponsorship_available",
    });
    expect(computeRawJobContentHash(implicit)).toBe(computeRawJobContentHash(explicit));
    expect(computeRawJobContentHash(implicit).startsWith(`v${RAW_JOB_CONTENT_HASH_VERSION}:`)).toBe(
      true,
    );
  });

  it("normalizes whitespace but detects substantive text edits", () => {
    const base = makeRawJob();
    const whitespace = makeRawJob({
      title: "  Senior   Frontend\nEngineer ",
      description: "React\tTypeScript   hybrid role",
    });

    expect(computeRawJobContentHash(whitespace)).toBe(computeRawJobContentHash(base));
    expect(
      computeRawJobContentHash(
        makeRawJob({ description: "React TypeScript hybrid role. Remote." }),
      ),
    ).not.toBe(computeRawJobContentHash(base));
  });

  it("normalizes tracking URLs and fragments without hiding path or query edits", () => {
    const base = makeRawJob();
    const normalized = makeRawJob({
      url: "HTTPS://EXAMPLE.COM/jobs/123?utm_medium=email&utm_source=board#apply",
    });
    const differentPath = makeRawJob({ url: "https://example.com/jobs/456?utm_source=board" });
    const differentQuery = makeRawJob({ url: "https://example.com/jobs/123?team=core" });

    expect(computeRawJobContentHash(normalized)).toBe(computeRawJobContentHash(base));
    expect(computeRawJobContentHash(differentPath)).not.toBe(computeRawJobContentHash(base));
    expect(computeRawJobContentHash(differentQuery)).not.toBe(computeRawJobContentHash(base));
  });

  it("treats employment and language arrays as order-insensitive sets", () => {
    const base = makeRawJob();
    const reordered = makeRawJob({
      employment_types: ["full_time"],
      language_requirements: ["German", "English"],
    });
    const extra = makeRawJob({
      employment_types: ["full_time", "contract"],
    });

    expect(computeRawJobContentHash(reordered)).toBe(computeRawJobContentHash(base));
    expect(computeRawJobContentHash(extra)).not.toBe(computeRawJobContentHash(base));
  });

  it.each([
    ["title", { title: "Staff Frontend Engineer" }],
    ["company", { company: "Other Corp" }],
    ["location", { location: "Munich, Germany" }],
    ["country", { country: "Austria" }],
    ["country_code", { country_code: "AT" }],
    ["city", { city: "Munich" }],
    ["source_location", { source_location: "Munich, Germany" }],
    ["workplace_type", { workplace_type: "remote" }],
    ["is_remote", { is_remote: true }],
    ["salary", { salary: "€90k" }],
    ["visa_sponsorship", { visa_sponsorship: true }],
    ["work_authorization_status", { work_authorization_status: "sponsorship_unavailable" }],
    ["work_authorization_evidence", { work_authorization_evidence: "No sponsorship." }],
    ["language_evidence", { language_evidence: "German required." }],
    ["source_country_code", { source_country_code: "AT" }],
  ] as const)("changes the hash for a substantive %s edit", (_field, override) => {
    const base = computeRawJobContentHash(makeRawJob());
    expect(computeRawJobContentHash(makeRawJob(override))).not.toBe(base);
  });
});
