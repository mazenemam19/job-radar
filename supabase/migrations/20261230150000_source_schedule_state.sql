-- Source schedule state (#184, C3): additive, standalone per-source×mode state
-- reserved for later scheduler work (H). C3 never consults this table for real
-- selection or ingestion: dispatch-cursor.ts and fetch-jobs.ts keep their
-- existing catalog order, cursor rotation and bounded batch selection intact.
-- Service-role only (RLS enabled with no policies). Rollback:
--   drop table if exists public.source_schedule_state;

create table if not exists public.source_schedule_state (
  company_id text not null,
  mode text not null check (mode in ('local', 'global')),
  next_eligible_at timestamptz,
  due_class text not null default 'unknown' check (
    due_class in ('due', 'not_due', 'deferred', 'paused', 'manual_override', 'unknown')
  ),
  manual_override_kind text check (
    manual_override_kind is null
    or manual_override_kind in ('force_due', 'defer', 'pause', 'clear')
  ),
  manual_override_until timestamptz,
  manual_override_reason text,
  manual_override_set_at timestamptz,
  last_selected_at timestamptz,
  last_started_at timestamptz,
  last_completed_at timestamptz,
  last_success_at timestamptz,
  transient_failure_count integer not null default 0 check (transient_failure_count >= 0),
  hard_failure_count integer not null default 0 check (hard_failure_count >= 0),
  low_relevance_count integer not null default 0 check (low_relevance_count >= 0),
  review_state text not null default 'unreviewed' check (
    review_state in ('unreviewed', 'watch', 'needs_review', 'reviewed')
  ),
  review_updated_at timestamptz,
  fairness_cycle_key text,
  schedule_score double precision,
  schedule_score_explanation jsonb not null default '{}'::jsonb,
  policy_version text not null default 'v1',
  cadence_class text,
  priority_class text,
  paused_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id, mode)
);

create index if not exists source_schedule_state_due_idx
  on public.source_schedule_state (due_class, next_eligible_at);

create index if not exists source_schedule_state_review_state_idx
  on public.source_schedule_state (review_state);

alter table public.source_schedule_state enable row level security;

revoke all on table public.source_schedule_state from public, anon, authenticated;
grant select, insert, update on table public.source_schedule_state to service_role;

comment on table public.source_schedule_state is
  'Future scheduler state keyed by company_id and mode; service-role only. C3 selection and ingestion never read or write this table; scheduler H consumes it.';
