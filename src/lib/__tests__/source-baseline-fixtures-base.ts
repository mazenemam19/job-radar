import type {
  SourceBaselineCatalogSource,
  SourceBaselinePostingFact,
} from "../source-baseline-report-types";
import type { SourceFetchAttemptRecord } from "../cron/source-fetch-attempt-types";

export const WINDOW_START = "2026-12-01T00:00:00.000Z";
export const WINDOW_END = "2026-12-15T00:00:00.000Z";
export const WINDOW_START_MS = Date.parse(WINDOW_START);
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export function atDay(day: number, hour = 10): string {
  return new Date(WINDOW_START_MS + (day - 1) * DAY_MS + hour * HOUR_MS).toISOString();
}

export interface AttemptOverrides extends Partial<SourceFetchAttemptRecord> {
  runId: string;
  companyId: string;
  selectedAt: string;
}

export function attempt(overrides: AttemptOverrides): SourceFetchAttemptRecord {
  const { runId, companyId, selectedAt, ...rest } = overrides;
  return {
    runId,
    companyId,
    selectedAt,
    trigger: "manual",
    companyName: `Company ${companyId}`,
    atsType: "greenhouse",
    slug: `slug-${companyId}`,
    mode: "global",
    state: "succeeded",
    startedAt: selectedAt,
    completedAt: selectedAt,
    durationMs: 100,
    errorClass: null,
    errorMessage: null,
    cooldownBlocked: false,
    budgetExceeded: false,
    providerRawCount: 0,
    normalizedCount: 0,
    validEmptyCount: 0,
    requestAttempts: 0,
    initialRequestCount: 0,
    retryCount: 0,
    retryAfter429Count: 0,
    listRequestCount: 0,
    pageRequestCount: 0,
    detailRequestCount: 0,
    cacheHitDetailCount: 0,
    requestDurationMs: 0,
    statusClassCounts: {
      "2xx": 0,
      "3xx": 0,
      "4xx": 0,
      "5xx": 0,
      "429": 0,
      network: 0,
      aborted: 0,
    },
    persistedCount: 0,
    upsertFailureCount: 0,
    lineageEnabled: true,
    newCount: 0,
    changedCount: 0,
    unchangedCount: 0,
    newDeCount: 0,
    newStudentCount: 0,
    newDeStudentCount: 0,
    partialPersist: false,
    newJobIds: [],
    unpersistedJobIds: [],
    ...rest,
  };
}

export function posting(
  overrides: Partial<SourceBaselinePostingFact> & { jobId: string },
): SourceBaselinePostingFact {
  const { jobId, ...rest } = overrides;
  return {
    jobId,
    postedAt: null,
    firstSeenAt: null,
    firstSeenBasis: "observed",
    dateUnknown: false,
    countryCode: null,
    employmentTypes: [],
    title: "",
    description: "",
    ...rest,
  };
}

function catalogSource(
  companyId: string,
  overrides: Partial<SourceBaselineCatalogSource>,
): SourceBaselineCatalogSource {
  return {
    companyId,
    companyName: `Company ${companyId}`,
    atsType: "greenhouse",
    slug: `slug-${companyId}`,
    createdAt: "2026-11-20T00:00:00.000Z",
    pipelineLocal: false,
    pipelineGlobal: true,
    isActive: true,
    ...overrides,
  };
}

export function fixtureCatalog(): SourceBaselineCatalogSource[] {
  return [
    catalogSource("c1", {
      createdAt: "2026-11-20T00:00:00.000Z",
      pipelineLocal: true,
      pipelineGlobal: false,
    }),
    catalogSource("c2", { createdAt: "2026-11-21T00:00:00.000Z" }),
    catalogSource("c3", { createdAt: "2026-11-22T00:00:00.000Z" }),
    catalogSource("c4", {
      createdAt: "2026-12-05T00:00:00.000Z",
    }),
    {
      companyId: "c5",
      companyName: "Inactive c5",
      atsType: "lever",
      slug: "slug-c5",
      createdAt: "2026-11-10T00:00:00.000Z",
      pipelineLocal: true,
      pipelineGlobal: false,
      isActive: false,
    },
  ];
}

export function fixturePostings(): SourceBaselinePostingFact[] {
  return [
    posting({
      jobId: "job-de-student",
      postedAt: "2026-12-01T09:00:00.000Z",
      firstSeenAt: "2026-12-01T11:00:00.000Z",
      countryCode: "DE",
      employmentTypes: ["working_student"],
      title: "Working Student Frontend",
      description: "React TypeScript",
    }),
    posting({
      jobId: "job-legacy",
      firstSeenBasis: "legacy_baseline",
      firstSeenAt: null,
      postedAt: "2026-11-01T00:00:00.000Z",
      countryCode: "DE",
      employmentTypes: ["working_student"],
      title: "Legacy Working Student",
    }),
    posting({
      jobId: "job-us-observed",
      postedAt: "2026-12-01T00:00:00.000Z",
      firstSeenAt: "2026-12-01T12:00:00.000Z",
      countryCode: "US",
      employmentTypes: ["full_time"],
      title: "Frontend Engineer",
    }),
    posting({
      jobId: "job-de-observed",
      postedAt: "2026-12-01T23:00:00.000Z",
      firstSeenAt: "2026-12-02T11:00:00.000Z",
      countryCode: "DE",
      employmentTypes: ["full_time"],
      title: "Frontend Engineer",
    }),
    posting({
      jobId: "job-date-unknown",
      postedAt: "2026-12-06T10:00:00.000Z",
      firstSeenAt: "2026-12-06T11:00:00.000Z",
      dateUnknown: true,
      countryCode: "DE",
      employmentTypes: ["full_time"],
      title: "Frontend Engineer",
    }),
    posting({
      jobId: "job-missing-posted",
      postedAt: null,
      firstSeenAt: "2026-12-06T12:00:00.000Z",
      countryCode: "DE",
      employmentTypes: ["full_time"],
      title: "Frontend Engineer",
    }),
  ];
}
