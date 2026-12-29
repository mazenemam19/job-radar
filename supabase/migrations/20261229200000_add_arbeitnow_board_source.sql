-- Arbeitnow job-board connector (#160): one catalog row dispatches the
-- public job-board feed (GET https://www.arbeitnow.com/api/job-board-api).
-- Arbeitnow is a German job board, so the catalog row carries Germany / DE flag;
-- jobs keep their own listing company and source_name "Arbeitnow".
--
-- Extend the ats check constraint, keeping its live list intact, and add
-- 'arbeitnow'.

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
        'arbeitnow'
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
  'Arbeitnow',
  'arbeitnow',
  'arbeitnow',
  'Germany',
  '🇩🇪',
  null,
  false,
  true,
  false,
  true,
  false
where not exists (select 1 from public.ats_companies where name = 'Arbeitnow');
