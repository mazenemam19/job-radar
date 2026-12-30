-- Hardening follow-up for source_fetch_attempts (#183).
-- Rollback: drop table public.source_fetch_attempts; the nullable
-- cron_logs_v2.run_id column may remain in place (benign) or be removed with
-- alter table public.cron_logs_v2 drop column if exists run_id.

alter table public.source_fetch_attempts
  drop constraint if exists source_fetch_attempts_new_job_ids_parity_check;

alter table public.source_fetch_attempts
  add constraint source_fetch_attempts_new_job_ids_parity_check
  check (new_count = coalesce(array_length(new_job_ids, 1), 0));
