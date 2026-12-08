-- Per-user source-country visibility (issue #81). raw_jobs.source_country_code
-- records the employer's ATS-source country, separate from country_code, which
-- is the posting location. It is derived from the catalog country_flag (ISO
-- regional indicator pairs); country-less sources (Global/Worldwide) stay NULL
-- and are never excluded. The profile's source_country_exclusions list is
-- applied before the 2,000-row candidate cap so exclusions cannot be starved
-- by the limit; postings with an unknown source country stay visible.

alter table public.raw_jobs
  add column if not exists source_country_code text;

update public.raw_jobs as job
set source_country_code = cat.source_country_code
from (
  select name,
    max(case country_flag
      when '🇺🇸' then 'US'
      when '🇬🇧' then 'GB'
      when '🇩🇪' then 'DE'
      when '🇫🇷' then 'FR'
      when '🇪🇬' then 'EG'
      when '🇳🇱' then 'NL'
      when '🇪🇸' then 'ES'
      when '🇮🇹' then 'IT'
      when '🇵🇱' then 'PL'
      when '🇨🇦' then 'CA'
      when '🇦🇺' then 'AU'
      when '🇸🇪' then 'SE'
      when '🇳🇴' then 'NO'
      when '🇩🇰' then 'DK'
      when '🇫🇮' then 'FI'
      when '🇵🇹' then 'PT'
      when '🇨🇿' then 'CZ'
      when '🇷🇴' then 'RO'
      when '🇭🇺' then 'HU'
      when '🇦🇹' then 'AT'
      when '🇨🇭' then 'CH'
      when '🇧🇪' then 'BE'
      when '🇧🇬' then 'BG'
      when '🇮🇪' then 'IE'
      when '🇸🇬' then 'SG'
      when '🇯🇵' then 'JP'
      when '🇿🇦' then 'ZA'
      when '🇬🇮' then 'GI'
      when '🇲🇽' then 'MX'
      when '🇦🇷' then 'AR'
      when '🇧🇷' then 'BR'
      when '🇮🇳' then 'IN'
      when '🇮🇩' then 'ID'
      when '🇵🇭' then 'PH'
      when '🇸🇦' then 'SA'
      when '🇦🇪' then 'AE'
      when '🇱🇺' then 'LU'
      when '🇰🇪' then 'KE'
      else null
    end) as source_country_code
  from public.ats_companies
  group by name
) as cat
where job.source_name = cat.name;

create or replace function public.jr_get_filtered_raw_jobs_for_profile(
  p_modes text[], p_job_age_days int, p_all_level_terms text[],
  p_selected_level_terms text[], p_excluded_terms text[], p_required_terms text[],
  p_skill_terms text[], p_blacklist_terms text[], p_global_allowed_terms text[],
  p_global_blocked_terms text[], p_search_profile jsonb, p_limit int default 2000
)
returns jsonb language sql stable set statement_timeout = '30s' as $$
  with cutoff as materialized (
    select now() - make_interval(days => greatest(p_job_age_days, 0)) as ts
  ), preferences as materialized (
    select
      case when jsonb_typeof(p_search_profile->'locations') = 'array' then p_search_profile->'locations' else '[]'::jsonb end as locations,
      case when jsonb_typeof(p_search_profile->'workplace_types') = 'array' then array(select jsonb_array_elements_text(p_search_profile->'workplace_types')) else '{}'::text[] end as workplace_types,
      case when jsonb_typeof(p_search_profile->'employment_types') = 'array' then array(select jsonb_array_elements_text(p_search_profile->'employment_types')) else '{}'::text[] end as employment_types,
      case when jsonb_typeof(p_search_profile->'source_country_exclusions') = 'array' then array(select upper(jsonb_array_elements_text(p_search_profile->'source_country_exclusions'))) else '{}'::text[] end as source_country_exclusions
  ), after_date as materialized (
    select job.id, job.fetched_at, job.workplace_type, job.employment_types, job.country_code, job.city, job.source_country_code
    from public.raw_jobs as job, cutoff
    where job.mode = any(p_modes) and job.date_unknown and job.fetched_at >= cutoff.ts
    union all
    select job.id, job.fetched_at, job.workplace_type, job.employment_types, job.country_code, job.city, job.source_country_code
    from public.raw_jobs as job, cutoff
    where job.mode = any(p_modes) and not job.date_unknown
      and job.posted_at is not null and job.posted_at >= cutoff.ts
    union all
    select job.id, job.fetched_at, job.workplace_type, job.employment_types, job.country_code, job.city, job.source_country_code
    from public.raw_jobs as job, cutoff
    where job.mode = any(p_modes) and not job.date_unknown
      and job.posted_at is null and job.fetched_at >= cutoff.ts
  ), after_workplace as materialized (
    select job.* from after_date as job, preferences
    where cardinality(preferences.workplace_types) = 0
      or job.workplace_type = 'unknown' or job.workplace_type = any(preferences.workplace_types)
  ), after_employment as materialized (
    select job.* from after_workplace as job, preferences
    where cardinality(preferences.employment_types) = 0
      or coalesce(cardinality(job.employment_types), 0) = 0
      or job.employment_types && preferences.employment_types
  ), after_source_country as materialized (
    select job.* from after_employment as job, preferences
    where cardinality(preferences.source_country_exclusions) = 0
      or job.source_country_code is null
      or not (upper(job.source_country_code) = any(preferences.source_country_exclusions))
  ), after_location as materialized (
    select job.* from after_source_country as job, preferences
    where jsonb_array_length(preferences.locations) = 0 or job.country_code is null
      or exists (
        select 1 from jsonb_array_elements(preferences.locations) as preferred_location
        where upper(preferred_location->>'country_code') = upper(job.country_code)
          and (job.city is null
            or exists (
              select 1 from jsonb_array_elements_text(
                case when jsonb_typeof(preferred_location->'cities') = 'array' then preferred_location->'cities' else '[]'::jsonb end
              ) as preferred_city
              where lower(trim(preferred_city)) = lower(trim(job.city))
            )
            or (job.workplace_type = 'remote' and preferred_location->>'remote_countrywide' = 'true')
            or (job.workplace_type in ('on_site', 'hybrid') and preferred_location->>'country_wide' = 'true'))
      )
  ), limited as materialized (
    select id, fetched_at from after_location
    order by fetched_at desc, id desc
    limit greatest(p_limit, 0)
  )
  select jsonb_build_object(
    'jobs', coalesce((
      select jsonb_agg(to_jsonb(job) order by limited.fetched_at desc, limited.id desc)
      from limited join public.raw_jobs as job using (id)
    ), '[]'::jsonb),
    'funnel', jsonb_build_object(
      'total_fetched', (select count(*) from public.raw_jobs where mode = any(p_modes)),
      'after_date_filter', (select count(*) from after_date),
      'after_workplace_filter', (select count(*) from after_workplace),
      'after_employment_filter', (select count(*) from after_employment),
      'after_source_country_filter', (select count(*) from after_source_country),
      'after_location_filter', (select count(*) from after_location)
    )
  );
$$;
