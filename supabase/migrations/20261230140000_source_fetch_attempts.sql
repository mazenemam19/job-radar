-- Source fetch attempt facts (#183): one row per selected company×mode task
-- per cron run. Shared run identity is stored on cron_logs_v2.run_id.
-- Collection is disabled by SOURCE_FETCH_TELEMETRY_ENABLED=false/0/off/no;
-- dropping this standalone table does not affect scraping or cursor state.

alter table public.cron_logs_v2
  add column if not exists run_id text;

create table if not exists public.source_fetch_attempts (
  run_id text not null,
  trigger text not null check (trigger in ('github_actions', 'vercel_cron', 'manual')),
  company_id text not null,
  company_name text not null,
  ats_type text not null,
  slug text not null,
  mode text not null check (mode in ('local', 'global')),
  state text not null check (
    state in ('selected', 'skipped', 'succeeded', 'empty', 'failed', 'persist-failed')
  ),
  selected_at timestamptz not null,
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  error_class text,
  error_message text,
  cooldown_blocked boolean not null default false,
  budget_exceeded boolean not null default false,
  provider_raw_count integer not null default 0 check (provider_raw_count >= 0),
  normalized_count integer not null default 0 check (normalized_count >= 0),
  valid_empty_count integer not null default 0 check (valid_empty_count in (0, 1)),
  request_attempts integer not null default 0 check (request_attempts >= 0),
  initial_request_count integer not null default 0 check (initial_request_count >= 0),
  retry_count integer not null default 0 check (retry_count >= 0),
  retry_after_429_count integer not null default 0 check (retry_after_429_count >= 0),
  list_request_count integer not null default 0 check (list_request_count >= 0),
  page_request_count integer not null default 0 check (page_request_count >= 0),
  detail_request_count integer not null default 0 check (detail_request_count >= 0),
  cache_hit_detail_count integer not null default 0 check (cache_hit_detail_count >= 0),
  request_duration_ms integer not null default 0 check (request_duration_ms >= 0),
  status_class_counts jsonb not null default '{}'::jsonb,
  persisted_count integer not null default 0 check (persisted_count >= 0),
  upsert_failure_count integer not null default 0 check (upsert_failure_count >= 0),
  lineage_enabled boolean not null default true,
  new_count integer not null default 0 check (new_count >= 0),
  changed_count integer not null default 0 check (changed_count >= 0),
  unchanged_count integer not null default 0 check (unchanged_count >= 0),
  new_de_count integer not null default 0 check (new_de_count >= 0),
  new_student_count integer not null default 0 check (new_student_count >= 0),
  new_de_student_count integer not null default 0 check (new_de_student_count >= 0),
  partial_persist boolean not null default false,
  new_job_ids text[] not null default '{}',
  unpersisted_job_ids text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (run_id, company_id, mode),
  constraint source_fetch_attempts_reconcile_check check (
    not lineage_enabled or new_count + changed_count + unchanged_count = persisted_count
  ),
  constraint source_fetch_attempts_valid_empty_check check (
    (state = 'empty' and valid_empty_count = 1)
    or (state <> 'empty' and valid_empty_count = 0)
  ),
  constraint source_fetch_attempts_unpersisted_parity_check check (
    upsert_failure_count = coalesce(array_length(unpersisted_job_ids, 1), 0)
  ),
  constraint source_fetch_attempts_partial_persist_check check (
    partial_persist = (upsert_failure_count > 0 and persisted_count > 0)
  ),
  constraint source_fetch_attempts_request_count_check check (
    request_attempts = initial_request_count + retry_count
  ),
  constraint source_fetch_attempts_request_kind_check check (
    request_attempts = list_request_count + page_request_count + detail_request_count
  ),
  constraint source_fetch_attempts_retry_after_429_check check (
    retry_after_429_count <= retry_count
  ),
  constraint source_fetch_attempts_new_facets_check check (
    new_de_count <= new_count
    and new_student_count <= new_count
    and new_de_student_count <= least(new_de_count, new_student_count)
  )
);

create index if not exists source_fetch_attempts_company_mode_selected_idx
  on public.source_fetch_attempts (company_id, mode, selected_at desc);

create index if not exists source_fetch_attempts_selected_at_idx
  on public.source_fetch_attempts (selected_at desc);

alter table public.source_fetch_attempts enable row level security;

revoke all on table public.source_fetch_attempts from public, anon, authenticated;
grant select, insert on table public.source_fetch_attempts to service_role;

comment on table public.source_fetch_attempts is
  'One immutable fact row per selected company×mode fetch task per cron run; service-role only.';
