-- Per-user record of which candidate jobs have already been listed in a
-- job-alert email, so a job appears in at most one email per user.
-- Follows the user_job_gemini_reviews FK pattern: cascade with raw_jobs so
-- the 90-day retention prune cannot orphan rows. RLS is enabled with no
-- policies — the table is service-role only (cron email path).

create table if not exists public.user_emailed_job_candidates (
  user_id uuid not null references public.user_profiles (id) on delete cascade,
  job_id text not null references public.raw_jobs (id) on delete cascade on update cascade,
  emailed_at timestamptz not null default now(),
  primary key (user_id, job_id)
);

comment on table public.user_emailed_job_candidates is
  'Job ids already listed in a candidate email per user; service-role only.';

alter table public.user_emailed_job_candidates enable row level security;
