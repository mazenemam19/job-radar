-- Working Nomads job-board connector (#165): one catalog row dispatches the
-- public exposed-jobs feed (GET https://www.workingnomads.com/api/exposed_jobs/).
-- country / country_flag carry the board's worldwide label; the globe flag
-- maps to no ISO code, so the row creates no source-country toggle and no HQ
-- chip (source_country_code stays NULL for board jobs), matching the board's
-- remote-first nature. Jobs keep their own listing company and source_name
-- "Working Nomads".
--
-- Extend the ats check constraint, keeping its live list intact, and add
-- 'workingnomads'.

alter table public.ats_companies
  drop constraint if exists ats_companies_ats_check;

alter table public.ats_companies
  add constraint ats_companies_ats_check
  check (
    ats = any (
      array[
        'greenhouse',
        'lever',
        'ashby',
        'workable',
        'teamtailor',
        'breezy',
        'smartrecruiters',
        'bamboohr',
        'jazzhr',
        'remotive',
        'remoteok',
        'himalayas',
        'arbeitnow',
        'weworkremotely',
        'workingnomads'
      ]::text[]
    )
  );

insert into public.ats_companies (
  name,
  ats,
  slug,
  country,
  country_flag,
  city,
  pipeline_local,
  pipeline_global,
  pipeline_visa,
  is_active,
  is_featured
)
select
  'Working Nomads',
  'workingnomads',
  'workingnomads',
  'Worldwide',
  '🌍',
  null,
  false,
  true,
  false,
  true,
  false
where not exists (select 1 from public.ats_companies where name = 'Working Nomads');
