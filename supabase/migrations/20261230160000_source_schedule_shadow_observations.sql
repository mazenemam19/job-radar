-- Shadow scheduler observation records: additive, service-role only table
-- written observationally after real cron runs. Production selection never
-- reads this table and source_schedule_state is never written by shadow
-- recording. Collection is disabled independently by
-- SOURCE_SCHEDULE_SHADOW_ENABLED=false/0/off/no.
-- Rollback: drop table if exists public.source_schedule_shadow_observations;

create table if not exists public.source_schedule_shadow_observations (
  run_id text not null primary key,
  observed_at timestamptz not null,
  policy_version text not null,
  actual_selected_task_keys text[] not null default '{}'::text[],
  hypothetical_selected_task_keys text[] not null default '{}'::text[],
  hypothetical_core_task_keys text[] not null default '{}'::text[],
  hypothetical_background_task_keys text[] not null default '{}'::text[],
  core_deferred_count integer not null default 0 check (core_deferred_count >= 0),
  max_due_lateness_ms bigint not null default 0 check (max_due_lateness_ms >= 0),
  capacity_infeasible boolean not null default false,
  due_core_count integer not null default 0 check (due_core_count >= 0),
  due_background_count integer not null default 0 check (due_background_count >= 0),
  selection_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists source_schedule_shadow_observations_observed_at_idx
  on public.source_schedule_shadow_observations (observed_at);

create index if not exists source_schedule_shadow_observations_policy_idx
  on public.source_schedule_shadow_observations (policy_version, observed_at);

alter table public.source_schedule_shadow_observations enable row level security;

revoke all on table public.source_schedule_shadow_observations from public, anon, authenticated;
grant select, insert, update, delete on table public.source_schedule_shadow_observations to service_role;

comment on table public.source_schedule_shadow_observations is
  'Observational shadow-scheduler selection/capacity snapshots per real cron run; service-role only. Never consumed by production selection.';
