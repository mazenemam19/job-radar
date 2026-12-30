-- We Work Remotely job-board connector (#164): one catalog row dispatches the
-- public all-jobs RSS feed (GET https://weworkremotely.com/remote-jobs.rss).
-- country / country_flag carry the board's own worldwide label; the globe
-- flag maps to no ISO code, so the row creates no source-country toggle and
-- no HQ chip (source_country_code stays NULL for board jobs), matching the
-- board's remote-first nature. Jobs keep their own listing company and
-- source_name "We Work Remotely".
--
-- Extend the ats check constraint, keeping its live list intact, and add
-- 'weworkremotely'.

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
        'weworkremotely'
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
  'We Work Remotely',
  'weworkremotely',
  'weworkremotely',
  'Worldwide',
  '🌍',
  null,
  false,
  true,
  false,
  true,
  false
where not exists (select 1 from public.ats_companies where name = 'We Work Remotely');
