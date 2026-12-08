-- Remotive job-board connector (#70): one catalog row dispatches the whole
-- public board (GET https://remotive.com/api/remote-jobs). country /
-- country_flag carry the board's own "Worldwide" label; the globe flag maps
-- to no ISO code, so the row creates no source-country toggle in Settings
-- and no HQ chip (source_country_code stays NULL for board jobs), matching
-- the board's country-less nature.
--
-- The ats check constraint predates the migrations folder and still allows
-- 'jazzhr'; keep the live list intact and add 'remotive'.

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
        'remotive'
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
  'Remotive',
  'remotive',
  'remotive',
  'Worldwide',
  '🌍',
  null,
  false,
  true,
  false,
  true,
  false
where not exists (select 1 from public.ats_companies where name = 'Remotive');
