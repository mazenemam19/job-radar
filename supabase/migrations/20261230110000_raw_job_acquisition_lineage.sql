-- Acquisition lineage for raw_jobs (#182).
--
-- first_seen_at is populated only by observed writes and never backfilled:
-- pre-lineage rows keep NULL first_seen_at with first_seen_basis = legacy_baseline.
-- last_seen_at and last_seen_run_id record the latest observing write.
-- content_hash hashes normalized substantive content; revision_count and
-- last_changed_at count distinct substantive hash transitions after an observed
-- or initialized baseline. Legacy NULL-hash rows initialize content_hash on
-- their first observed conflict without incrementing revision_count.

alter table public.raw_jobs
  add column if not exists first_seen_at timestamptz,
  add column if not exists first_seen_basis text not null default 'legacy_baseline',
  add column if not exists last_seen_at timestamptz,
  add column if not exists last_seen_run_id text,
  add column if not exists content_hash text,
  add column if not exists revision_count integer not null default 0,
  add column if not exists last_changed_at timestamptz;

alter table public.raw_jobs
  drop constraint if exists raw_jobs_first_seen_basis_check;

alter table public.raw_jobs
  add constraint raw_jobs_first_seen_basis_check
  check (
    (first_seen_basis = 'observed' and first_seen_at is not null)
    or (first_seen_basis = 'legacy_baseline' and first_seen_at is null)
  );

alter table public.raw_jobs
  drop constraint if exists raw_jobs_revision_count_check;

alter table public.raw_jobs
  add constraint raw_jobs_revision_count_check
  check (revision_count >= 0);

-- Pre-lineage rows cannot recover discovery time. Record the previous
-- fetched_at as the available legacy last observation and leave first sight
-- unknown; content_hash stays NULL until an observed write initializes it.
update public.raw_jobs as job
set
  first_seen_at = null,
  first_seen_basis = 'legacy_baseline',
  last_seen_at = coalesce(job.last_seen_at, job.fetched_at, job.created_at),
  last_seen_run_id = null,
  content_hash = null,
  revision_count = 0,
  last_changed_at = null
where job.content_hash is null
  and job.last_seen_at is null
  and job.first_seen_basis = 'legacy_baseline';

create or replace function public.jr_upsert_raw_jobs(
  p_rows jsonb,
  p_run_id text default null
)
returns table (job_id text, outcome text)
language plpgsql
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row record;
  v_existing public.raw_jobs%rowtype;
  v_outcome text;
  v_attempts integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'jr_upsert_raw_jobs expects a JSON array of raw job rows';
  end if;

  for v_row in
    select deduped.*
    from (
      select distinct on (parsed.id)
        parsed.id,
        parsed.title,
        parsed.company,
        parsed.location,
        parsed.country,
        parsed.country_flag,
        parsed.url,
        parsed.description,
        parsed.posted_at,
        parsed.fetched_at,
        parsed.date_unknown,
        parsed.is_remote,
        parsed.salary,
        parsed.mode,
        parsed.visa_sponsorship,
        parsed.source_name,
        parsed.ats_type,
        parsed.source_location,
        parsed.country_code,
        parsed.city,
        parsed.workplace_type,
        parsed.employment_types,
        parsed.work_authorization_status,
        parsed.work_authorization_evidence,
        parsed.language_requirements,
        parsed.language_evidence,
        parsed.source_country_code,
        parsed.content_hash,
        parsed.ordinal
      from (
        select
          elem.ordinal,
          nullif(elem.payload->>'id', '') as id,
          elem.payload->>'title' as title,
          elem.payload->>'company' as company,
          elem.payload->>'location' as location,
          elem.payload->>'country' as country,
          elem.payload->>'country_flag' as country_flag,
          elem.payload->>'url' as url,
          elem.payload->>'description' as description,
          nullif(elem.payload->>'posted_at', '')::timestamptz as posted_at,
          nullif(elem.payload->>'fetched_at', '')::timestamptz as fetched_at,
          coalesce((elem.payload->>'date_unknown')::boolean, false) as date_unknown,
          coalesce((elem.payload->>'is_remote')::boolean, false) as is_remote,
          elem.payload->>'salary' as salary,
          elem.payload->>'mode' as mode,
          coalesce((elem.payload->>'visa_sponsorship')::boolean, false) as visa_sponsorship,
          elem.payload->>'source_name' as source_name,
          elem.payload->>'ats_type' as ats_type,
          elem.payload->>'source_location' as source_location,
          nullif(elem.payload->>'country_code', '') as country_code,
          nullif(elem.payload->>'city', '') as city,
          coalesce(nullif(elem.payload->>'workplace_type', ''), 'unknown') as workplace_type,
          case
            when jsonb_typeof(elem.payload->'employment_types') = 'array' then
              array(select jsonb_array_elements_text(elem.payload->'employment_types'))
            else '{}'::text[]
          end as employment_types,
          coalesce(nullif(elem.payload->>'work_authorization_status', ''), 'unclear')
            as work_authorization_status,
          elem.payload->>'work_authorization_evidence' as work_authorization_evidence,
          case
            when jsonb_typeof(elem.payload->'language_requirements') = 'array' then
              array(select jsonb_array_elements_text(elem.payload->'language_requirements'))
            else '{}'::text[]
          end as language_requirements,
          elem.payload->>'language_evidence' as language_evidence,
          nullif(elem.payload->>'source_country_code', '') as source_country_code,
          nullif(elem.payload->>'content_hash', '') as content_hash
        from jsonb_array_elements(p_rows) with ordinality as elem(payload, ordinal)
        where nullif(elem.payload->>'id', '') is not null
      ) as parsed
      order by parsed.id, parsed.ordinal
    ) as deduped
    order by deduped.ordinal
  loop
    v_outcome := null;
    v_attempts := 0;

    loop
      v_attempts := v_attempts + 1;

      select *
      into v_existing
      from public.raw_jobs as existing
      where existing.id = v_row.id
      for update;

      if found then
        if v_existing.content_hash is null
          or v_row.content_hash is null
          or v_existing.content_hash = v_row.content_hash then
          v_outcome := 'unchanged';
        else
          v_outcome := 'changed';
        end if;

        update public.raw_jobs as target
        set
          title = v_row.title,
          company = v_row.company,
          location = v_row.location,
          country = v_row.country,
          country_flag = v_row.country_flag,
          url = v_row.url,
          description = v_row.description,
          posted_at = v_row.posted_at,
          fetched_at = coalesce(v_row.fetched_at, v_now),
          date_unknown = v_row.date_unknown,
          is_remote = v_row.is_remote,
          salary = v_row.salary,
          mode = v_row.mode,
          visa_sponsorship = v_row.visa_sponsorship,
          source_name = v_row.source_name,
          ats_type = v_row.ats_type,
          source_location = coalesce(v_row.source_location, v_row.location),
          country_code = v_row.country_code,
          city = v_row.city,
          workplace_type = v_row.workplace_type,
          employment_types = v_row.employment_types,
          work_authorization_status = v_row.work_authorization_status,
          work_authorization_evidence = v_row.work_authorization_evidence,
          language_requirements = v_row.language_requirements,
          language_evidence = v_row.language_evidence,
          source_country_code = v_row.source_country_code,
          content_hash = coalesce(v_row.content_hash, target.content_hash),
          revision_count = target.revision_count
            + case when v_outcome = 'changed' then 1 else 0 end,
          last_changed_at = case
            when v_outcome = 'changed' then v_now
            else target.last_changed_at
          end,
          last_seen_at = v_now,
          last_seen_run_id = nullif(p_run_id, '')
        where target.id = v_row.id;

        exit;
      end if;

      begin
        insert into public.raw_jobs (
          id,
          title,
          company,
          location,
          country,
          country_flag,
          url,
          description,
          posted_at,
          fetched_at,
          date_unknown,
          is_remote,
          salary,
          mode,
          visa_sponsorship,
          source_name,
          ats_type,
          created_at,
          source_location,
          country_code,
          city,
          workplace_type,
          employment_types,
          work_authorization_status,
          work_authorization_evidence,
          language_requirements,
          language_evidence,
          source_country_code,
          first_seen_at,
          first_seen_basis,
          last_seen_at,
          last_seen_run_id,
          content_hash,
          revision_count,
          last_changed_at
        )
        values (
          v_row.id,
          v_row.title,
          v_row.company,
          v_row.location,
          v_row.country,
          v_row.country_flag,
          v_row.url,
          v_row.description,
          v_row.posted_at,
          coalesce(v_row.fetched_at, v_now),
          v_row.date_unknown,
          v_row.is_remote,
          v_row.salary,
          v_row.mode,
          v_row.visa_sponsorship,
          v_row.source_name,
          v_row.ats_type,
          v_now,
          coalesce(v_row.source_location, v_row.location),
          v_row.country_code,
          v_row.city,
          v_row.workplace_type,
          v_row.employment_types,
          v_row.work_authorization_status,
          v_row.work_authorization_evidence,
          v_row.language_requirements,
          v_row.language_evidence,
          v_row.source_country_code,
          v_now,
          'observed',
          v_now,
          nullif(p_run_id, ''),
          v_row.content_hash,
          0,
          null
        );
        v_outcome := 'inserted';
        exit;
      exception when unique_violation then
        if v_attempts >= 3 then
          raise;
        end if;
      end;
    end loop;

    job_id := v_row.id;
    outcome := v_outcome;
    return next;
  end loop;
end;
$$;

revoke all on function public.jr_upsert_raw_jobs(jsonb, text) from public;
grant execute on function public.jr_upsert_raw_jobs(jsonb, text) to service_role;
