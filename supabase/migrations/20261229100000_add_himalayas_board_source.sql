-- Himalayas job-board connector (#151): one catalog row dispatches the
-- public jobs feed (GET https://himalayas.app/jobs/api). country /
-- country_flag carry the board's own "Worldwide" label; the globe flag maps
-- to no ISO code, so the row creates no source-country toggle in Settings
-- and no HQ chip (source_country_code stays NULL for board jobs), matching
-- the board's country-less nature.
--
-- Extend the ats check constraint, keeping its live list intact, and add
-- 'himalayas'.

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
        'himalayas'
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
  'Himalayas',
  'himalayas',
  'himalayas',
  'Worldwide',
  '🌍',
  null,
  false,
  true,
  false,
  true,
  false
where not exists (select 1 from public.ats_companies where name = 'Himalayas');
