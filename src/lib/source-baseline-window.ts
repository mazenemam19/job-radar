import {
  SOURCE_BASELINE_ATTEMPT_COLUMNS,
  SOURCE_BASELINE_CATALOG_COLUMNS,
  SOURCE_BASELINE_POSTING_COLUMNS,
  SOURCE_BASELINE_QUERY_VERSION,
} from "./source-baseline-report-types";
import type {
  SourceBaselineFrozenQuery,
  SourceBaselineQueryMetadata,
} from "./source-baseline-report-output-types";

const DAY_MS = 86_400_000;

export interface NormalizedSourceBaselineWindow {
  start: string;
  end: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  durationDays: number;
}

const ZONED_TIMESTAMP_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/i;

export function normalizeSourceBaselineWindow(
  windowStart: string,
  windowEnd: string,
): NormalizedSourceBaselineWindow {
  const startMs = Date.parse(windowStart);
  const endMs = Date.parse(windowEnd);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error("Source baseline report requires valid windowStart and windowEnd timestamps");
  }
  if (
    !ZONED_TIMESTAMP_PATTERN.test(windowStart.trim()) ||
    !ZONED_TIMESTAMP_PATTERN.test(windowEnd.trim())
  ) {
    throw new Error(
      "Source baseline report requires explicit UTC timestamps with Z or numeric offset",
    );
  }
  if (startMs >= endMs) {
    throw new Error("Source baseline report requires windowStart before windowEnd");
  }
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    startMs,
    endMs,
    durationMs: endMs - startMs,
    durationDays: (endMs - startMs) / DAY_MS,
  };
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function attemptsQuery(window: NormalizedSourceBaselineWindow): SourceBaselineFrozenQuery {
  return {
    id: "attempts",
    table: "source_fetch_attempts",
    operation: "select",
    readOnly: true,
    select: [...SOURCE_BASELINE_ATTEMPT_COLUMNS],
    filters: {
      selected_at_gte: window.start,
      selected_at_lte: window.end,
    },
    order: ["selected_at asc", "run_id asc", "company_id asc", "mode asc"],
    sql: [
      "select",
      `  ${SOURCE_BASELINE_ATTEMPT_COLUMNS.join(", ")}`,
      "from public.source_fetch_attempts",
      `where selected_at >= ${sqlLiteral(window.start)}::timestamptz`,
      `  and selected_at <= ${sqlLiteral(window.end)}::timestamptz`,
      "order by selected_at asc, run_id asc, company_id asc, mode asc;",
    ].join("\n"),
  };
}

function postingsQuery(): SourceBaselineFrozenQuery {
  return {
    id: "postings",
    table: "raw_jobs",
    operation: "select",
    readOnly: true,
    select: [...SOURCE_BASELINE_POSTING_COLUMNS],
    filters: {
      id_in: "$1::text[] = distinct new_job_ids from attempts in the frozen window",
    },
    order: ["id asc"],
    sql: [
      "select",
      `  ${SOURCE_BASELINE_POSTING_COLUMNS.join(", ")}`,
      "from public.raw_jobs",
      "where id = any($1::text[])",
      "order by id asc;",
    ].join("\n"),
  };
}

function catalogQuery(): SourceBaselineFrozenQuery {
  return {
    id: "catalog",
    table: "ats_companies",
    operation: "select",
    readOnly: true,
    select: [...SOURCE_BASELINE_CATALOG_COLUMNS],
    filters: {
      snapshot: "current catalog snapshot read alongside the frozen attempt window",
    },
    order: ["created_at asc", "id asc"],
    sql: [
      "select",
      `  ${SOURCE_BASELINE_CATALOG_COLUMNS.join(", ")}`,
      "from public.ats_companies",
      "order by created_at asc, id asc;",
    ].join("\n"),
  };
}

export function buildSourceBaselineQueryMetadata(
  windowStart: string,
  windowEnd: string,
): SourceBaselineQueryMetadata {
  const window = normalizeSourceBaselineWindow(windowStart, windowEnd);
  return {
    version: SOURCE_BASELINE_QUERY_VERSION,
    windowStart: window.start,
    windowEnd: window.end,
    queries: {
      attempts: attemptsQuery(window),
      postings: postingsQuery(),
      catalog: catalogQuery(),
    },
  };
}
