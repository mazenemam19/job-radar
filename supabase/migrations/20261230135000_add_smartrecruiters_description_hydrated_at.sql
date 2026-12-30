alter table public.raw_jobs
  add column if not exists description_hydrated_at timestamptz;
