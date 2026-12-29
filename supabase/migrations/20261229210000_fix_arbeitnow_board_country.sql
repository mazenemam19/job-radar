-- Arbeitnow board connector catalog correction (#160 review): board rows
-- carry the board's worldwide label so source_country_code stays NULL for
-- board jobs (matching Remotive, RemoteOK, and Himalayas) instead of
-- stamping DE onto every Arbeitnow listing. Also clears the DE codes the
-- initial catalog row already stamped on ingested Arbeitnow rows.

update public.ats_companies
set country = 'Worldwide',
    country_flag = '🌍'
where ats = 'arbeitnow';

update public.raw_jobs
set source_country_code = null
where ats_type = 'arbeitnow'
  and source_country_code is not null;
