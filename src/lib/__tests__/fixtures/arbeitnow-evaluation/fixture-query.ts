import {
  ARBEITNOW_COMPARISON_COLUMNS,
  ARBEITNOW_RAW_JOB_COLUMNS,
} from "../../../arbeitnow-evaluation-loader";
import { CACHED_GEMINI_REVIEW_COLUMNS } from "../../../arbeitnow-evaluation-reviews";
import type { ArbeitnowEvaluationQueryMetadata } from "../../../arbeitnow-evaluation-types";
import {
  FIXTURE_WINDOW_END,
  FIXTURE_WINDOW_START,
  fixtureComparisonJobs,
  fixtureJobs,
} from "./fixture";

export const fixtureQueryMetadata: ArbeitnowEvaluationQueryMetadata = {
  table: "raw_jobs",
  atsType: "arbeitnow",
  windowField: "fetched_at",
  filters: {
    atsType: "arbeitnow",
    fetchedAtGte: FIXTURE_WINDOW_START,
    fetchedAtLte: FIXTURE_WINDOW_END,
  },
  columns: ARBEITNOW_RAW_JOB_COLUMNS,
  order: ["fetched_at desc", "id asc"],
  pageSize: 1000,
  jobLimit: 5000,
  jobsLoaded: fixtureJobs.length,
  truncated: false,
  comparison: {
    table: "raw_jobs",
    filters: {
      atsTypeNot: "arbeitnow",
      fetchedAtGte: FIXTURE_WINDOW_START,
      fetchedAtLte: FIXTURE_WINDOW_END,
    },
    columns: ARBEITNOW_COMPARISON_COLUMNS,
    order: ["fetched_at desc", "id asc"],
    pageSize: 1000,
    limit: 5000,
    jobsLoaded: fixtureComparisonJobs.length,
    truncated: false,
  },
  cachedGemini: {
    table: "user_job_gemini_reviews",
    columns: CACHED_GEMINI_REVIEW_COLUMNS,
    promptHash: "fixture-prompt-hash",
    chunkSize: 150,
    chunksQueried: 1,
    rowsLoaded: 0,
    conflictingJobs: 0,
    selectsPrivateUserFields: false,
  },
};
