---
date: 2026-12-08
category: bugs
tags: [location, normalization, iso-3166, country-code, backfill, review-queue, postgres]
files:
  [
    src/lib/job-normalization.ts,
    src/lib/country-data.ts,
    src/lib/job-display.ts,
    src/lib/constants.ts,
    scripts/backfill-null-country-codes.ts,
    supabase/migrations/20261208000000_source_country_visibility.sql,
    supabase/migrations/20261208100000_source_country_code_decode.sql,
    supabase/migrations/20261208200000_location_uk_gb_normalization.sql,
  ]
---

# The location normalizer knew ~37 countries — real postings piled up in "Location needs review"

## Symptoms

User-reported (2026-12-08): the dashboard's "Location needs review" section showed postings whose raw location plainly names a country — "🌍 Greece" (Elastic), "🌍 Remote - Colombia" (Twilio), "🌍 Costa Rica" — yet they were classified `location_match_status: "uncertain"`, excluded from confirmed matches and ranking, with the country display reading "Unknown". The card rendered the raw location next to the 🌍 flag, so it _read_ as a verified country while the pipeline treated it as unknown.

## Root cause

`job-normalization.ts`'s `COUNTRY_CODES` covered ~37 country aliases (Germany, Egypt, UK, US, France, the Nordics, DACH, Brazil, India, Indonesia, Philippines, …). `matchCountry()` tests the location against that map only; Greece, Colombia, Costa Rica, South Korea, and ~150 other ISO countries fell through to `countryCode: null`. Two amplifiers:

- `isRegionalOrUnspecifiedLocation()` treats any location containing "remote" as regional, so "Remote - Colombia" lost even the title-based fallback.
- The bare two-letter-token branch validated against the same narrow `COUNTRY_NAMES`/`COUNTRY_FLAGS` sets.

## Quantified impact (production, 2026-12-08)

- 4,272 of 22,022 `raw_jobs` rows had `country_code IS NULL`.
- At least 572 named a missing country in `location`/`source_location` (25-country sample): Greece 81, Colombia 76, South Korea 45, Serbia 37, Lithuania 27, Cyprus 25, Estonia 24, Luxembourg 23, Latvia 20, Croatia 17, Costa Rica 16, …
- 314 of them had been fetched in the last 7 days — the feed kept generating unverified postings daily.
- The old normalizer also produced _wrong non-NULL stamps_: the bare-token branch turned "San Francisco, CA" into Canada, "Wilmington, DE" into Germany, "Indianapolis, IN" into India — rows that a NULL-only repair would never touch, still mis-filtering the RPC's location stage.

## Fix

1. **Full coverage** (`src/lib/country-data.ts`, split out of `job-normalization.ts`): `COUNTRY_CODES` → full ISO 3166-1 alpha-2 (~195) + common endonyms/exonyms (longest-alias-first keeps "north korea" over "korea", "papua new guinea" over "guinea"); `COUNTRY_NAMES` for every code; `CITY_COUNTRIES` ~50 → ~215 (feed-driven: Toronto, Shibuya, Koto City, 6th of October City, Maadi, Poznań, Medellín, Tampere, Jeddah, NYC, …); state/region aliases join the `california` precedent (Texas, Illinois, Colorado, Maryland, `U.S.`, `US-PERM`, `US-Remote`).
2. **Conservative guards** — the contract "never silently classify" shaped every edge:
   - 23 US-state-collision bare codes (AL…VA incl. AZ, IL, MA, MN, MT, TN, MO) are excluded from bare-token resolution: "Chicago, IL" resolves US via the city map, "Wilmington, DE" stays unresolved instead of Germany. The set's doc comment states the invariant (every state-abbreviation code added to `COUNTRY_NAMES` must be listed) — the review caught six missing codes empirically ("Phoenix, AZ" → Azerbaijan was a live regression).
   - `georgia` is deliberately absent as a country alias (US-state collision); country-Georgia resolves through Tbilisi.
   - Arrangement-only locations ("Hybrid", "In-Office", "N/A") stay unresolved — and `job-display.ts` now renders them as "🌍 Location not specified" instead of pretending the arrangement is a place (#135/#136). The check is Unicode-aware (`[^\p{L}]` strip) after review caught that `[^A-Za-z]` destroyed 東京/Москва.
   - "UK" normalizes to "GB" on profile save and in the RPC location predicate (`20261208200000`), so legacy UK-targeting profiles keep matching.
3. **Backfill as a repo script, not SQL** (`scripts/backfill-null-country-codes.ts`, `pnpm run backfill-country-codes`): two idempotent cursor passes — NULL rows, then collision-stamped rows (including clearing wrong stamps to NULL) — using the real normalizer, so no SQL country list can ever diverge from the code. Dry-run mode first; the source-country sibling column got the same treatment via a general `translate()`-based SQL decoder (`20261208100000`) verified 0-mismatch against the CASE backfill before applying.

## Verification

- Backfill run 1: 1,476 NULL rows resolved; 1,149 wrong stamps corrected (~149 cleared to NULL). Run 2 (city follow-up): 633 more. NULLs 4,272 → 2,312; the remainder is arrangement/placeholder strings only (Hybrid 627, empty 224, Remote 137, …) — the class #137 (Greenhouse `offices` field) will fix at the source.
- Spot checks: "Chicago, IL"→US (was Israel), "San Francisco, CA"→US (233 rows, was Canada), "Wilmington, DE"→null (was Germany), "Berlin, Germany"→DE intact (legit stamps preserved by the collision pass), "Greece"→GR, "Remote - Colombia"→CO, "Tampere"→FI, "Jeddah"→SA, "Toronto"→CA (83), "Shibuya"→JP (68).
- 624 vitest across the normalization suites; every guard has a regression test.

## Lessons

- Coverage bugs hide behind honest UI: the review queue did its job (nothing was silently mis-ranked), but "🌍 Greece" next to an unknown flag made correct behavior look broken. Display and resolution must agree on what "known" means.
- Expanding a lookup table expands its collision surface: the state-abbreviation exclusions and the `georgia` absence were as important as the additions, and an independent review caught six missing exclusions that tests alone hadn't.
- Data-driven closure beats speculative completeness: the residual-NULL distribution (top strings) defined exactly which cities/aliases mattered next (Toronto 138 rows, Shibuya 68, …).
- When the same mapping lives in two places (TS normalizer, SQL backfill), one must be generated from or verified against the other — the translate-decoder equivalence check and the script-based backfill both exist to prevent that divergence class.
