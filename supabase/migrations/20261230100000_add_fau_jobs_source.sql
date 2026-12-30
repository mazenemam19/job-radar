-- FAU Jobs source (#166): feed-only connector for Friedrich-Alexander-Universität
-- Erlangen-Nürnberg's public jobs RSS feed (GET https://www.jobs.fau.de/jobs/feed/).
-- Single-employer source (company "FAU", source_name "FAU Jobs"); the catalog row
-- carries Germany / DE flag and the global pipeline like other German employer rows.
--
-- Extend the ats check constraint, keeping its live list intact, and add 'fau'.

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
        'workingnomads',
        'fau'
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
  'FAU Jobs',
  'fau',
  'fau',
  'Germany',
  '🇩🇪',
  null,
  false,
  true,
  false,
  true,
  false
where not exists (select 1 from public.ats_companies where name = 'FAU Jobs');
