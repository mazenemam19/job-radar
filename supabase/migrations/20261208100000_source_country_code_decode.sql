-- Generalize the source-company-country decoder: any ISO regional indicator
-- flag pair decodes to its alpha-2 code, so the catalog and the backfill can
-- never diverge when a new flag is added (the CASE list in the previous
-- migration covered only the flags that existed at the time). Country-less
-- flags (the globe used by Global/Worldwide sources) stay NULL and are never
-- excluded. Verified equivalent to the CASE backfill on 2026-12-08: zero
-- mismatches across every raw_jobs row.

update public.raw_jobs as job
set source_country_code = cat.source_country_code
from (
  select name,
    max(
      case
        when translate(substring(country_flag from 1 for 1),
                       '🇦🇧🇨🇩🇪🇫🇬🇭🇮🇯🇰🇱🇲🇳🇴🇵🇶🇷🇸🇹🇺🇻🇼🇽🇾🇿',
                       'ABCDEFGHIJKLMNOPQRSTUVWXYZ') <> substring(country_flag from 1 for 1)
         and translate(substring(country_flag from 2 for 1),
                       '🇦🇧🇨🇩🇪🇫🇬🇭🇮🇯🇰🇱🇲🇳🇴🇵🇶🇷🇸🇹🇺🇻🇼🇽🇾🇿',
                       'ABCDEFGHIJKLMNOPQRSTUVWXYZ') <> substring(country_flag from 2 for 1)
        then translate(country_flag,
                       '🇦🇧🇨🇩🇪🇫🇬🇭🇮🇯🇰🇱🇲🇳🇴🇵🇶🇷🇸🇹🇺🇻🇼🇽🇾🇿',
                       'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
        else null
      end
    ) as source_country_code
  from public.ats_companies
  group by name
) as cat
where job.source_name = cat.name;
