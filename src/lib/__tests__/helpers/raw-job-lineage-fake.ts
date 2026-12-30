import type { RawJobLineageBasis } from "../../cron/raw-job-lineage";
import type { RawJobLineageRowPayload } from "../../cron/upsert-raw-jobs";

export interface StoredRawJobRow extends Omit<
  RawJobLineageRowPayload,
  "content_hash" | "created_at"
> {
  created_at: string;
  content_hash: string | null;
  first_seen_at: string | null;
  first_seen_basis: RawJobLineageBasis;
  last_seen_at: string | null;
  last_seen_run_id: string | null;
  revision_count: number;
  last_changed_at: string | null;
}

export interface FakeRpcArgs {
  p_rows?: RawJobLineageRowPayload[];
  p_run_id?: string;
}

export interface FakeLineageDbOptions {
  now?: () => string;
  failCalls?: number[];
}

function hasSubstantiveChange(existing: StoredRawJobRow, row: RawJobLineageRowPayload): boolean {
  if (existing.content_hash === null || row.content_hash === null) return false;
  if (existing.content_hash.split(":")[0] !== row.content_hash.split(":")[0]) return false;
  return existing.content_hash !== row.content_hash;
}

export function makeFakeLineageDb(options: FakeLineageDbOptions = {}) {
  const rows = new Map<string, StoredRawJobRow>();
  const rpcCalls: Array<{ name: string; args: FakeRpcArgs }> = [];
  const now = options.now ?? (() => new Date().toISOString());
  const failCalls = new Set(options.failCalls ?? []);
  let callCount = 0;

  function upsertRow(row: RawJobLineageRowPayload, runId: string | null, timestamp: string) {
    const existing = rows.get(row.id);
    if (!existing) {
      rows.set(row.id, {
        ...row,
        created_at: timestamp,
        fetched_at: row.fetched_at || timestamp,
        content_hash: row.content_hash ?? null,
        first_seen_at: timestamp,
        first_seen_basis: "observed",
        last_seen_at: timestamp,
        last_seen_run_id: runId,
        revision_count: 0,
        last_changed_at: null,
      });
      return "inserted";
    }

    const changed = hasSubstantiveChange(existing, row);
    rows.set(row.id, {
      ...existing,
      ...row,
      created_at: existing.created_at,
      fetched_at: row.fetched_at || timestamp,
      content_hash: row.content_hash ?? existing.content_hash,
      first_seen_at: existing.first_seen_at,
      first_seen_basis: existing.first_seen_basis,
      last_seen_at: timestamp,
      last_seen_run_id: runId,
      revision_count: existing.revision_count + (changed ? 1 : 0),
      last_changed_at: changed ? timestamp : existing.last_changed_at,
    });
    return changed ? "changed" : "unchanged";
  }

  async function rpc(name: string, args: FakeRpcArgs) {
    rpcCalls.push({ name, args });
    callCount += 1;
    if (name !== "jr_upsert_raw_jobs") {
      return { data: null, error: null };
    }
    if (failCalls.has(callCount)) {
      return { data: null, error: { message: "simulated chunk failure" } };
    }

    const seen = new Set<string>();
    const uniqueRows = (args.p_rows ?? []).filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });
    const timestamp = now();
    const runId = args.p_run_id?.trim() || null;
    const data = uniqueRows.map((row) => ({
      job_id: row.id,
      outcome: upsertRow(row, runId, timestamp),
    }));
    return { data, error: null };
  }

  function from(table: string) {
    if (table !== "raw_jobs") {
      return {
        select: () => ({
          in: async () => ({ data: [], error: null }),
        }),
      };
    }
    return {
      select: () => ({
        in: async (_column: string, ids: string[]) => ({
          data: ids.filter((id) => rows.has(id)).map((id) => ({ id })),
          error: null,
        }),
      }),
    };
  }

  return { db: { rpc, from }, rows, rpcCalls };
}
