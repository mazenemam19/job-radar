---
date: 2026-12-30
category: features
tags: [location, city, canonicalization, greenhouse, parsing, backfill, search-profile]
files:
  [
    src/lib/country-data.ts,
    src/lib/city-normalization.ts,
    src/lib/job-normalization.ts,
    src/lib/search-profile.ts,
    src/lib/search-profile-match.ts,
    src/lib/student-attribution.ts,
    src/lib/location-repair.ts,
    scripts/backfill-city-normalization.ts,
    package.json,
    src/lib/__tests__/city-identity.test.ts,
    src/lib/__tests__/city-identity-sql.test.ts,
    src/lib/__tests__/greenhouse-structured-location.test.ts,
    src/lib/__tests__/location-repair.test.ts,
    src/lib/__tests__/job-normalization.test.ts,
  ]
---

# Canonical city identity and structured Greenhouse location parsing

## Problem

SQL location matching compares city strings case-insensitively but is not
accent- or alias-aware. A saved target `Nürnberg` missed a posting normalized as
`Nuremberg` under city-constrained search, while Greenhouse pipe-formatted
locations could store the office/label prefix as the city (`DE Fürth 320`) and
never equal `Fürth`. Country-wide on-site/hybrid matching sometimes rescued known
rows, but city identity itself remained inconsistent between stored postings and
saved search profiles.

## Design

### Reviewed canonical aliases

`country-data.ts` adds `CANONICAL_CITY_ALIASES` (reviewed spelling,
transliteration, and endonym/exonym groups keyed by folded city text) and
`ALIAS_CITY_COUNTRIES` (known country for alias-only cities such as Fürth/DE and
Antwerp/BE). `CITY_COUNTRIES` entries resolve duplicate display identities too:
`Nuremberg`/`Nürnberg` → `Nürnberg`, `München`/`Munich` → `Munich`,
`Köln`/`Cologne` → `Cologne`, `Bangalore`/`Bengaluru` → `Bengaluru`, and
`Sao Paulo` → `São Paulo`.

`city-normalization.ts` provides the shared primitives:

- `canonicalizeCityName(value)` collapses whitespace; reviewed aliases resolve to
  their canonical display city. Unknown cities keep their trimmed/collapsed text
  rather than being guessed.
- `cityIdentityKey(value)` returns `known:<folded canonical>` for reviewed cities
  and `unknown:<lowercased collapsed text>` for unknown cities. Unknown keys
  preserve diacritics, so `Münster` and `Munster` stay distinct.
- `resolveKnownCityCountry(value)` resolves the reviewed country for a canonical
  city or alias (used for bare aliases such as `Wien` → Vienna/AT, `Milano` →
  Milan/IT, `Fürth` → Fürth/DE).

Folding handles `ß`/`ı`/`ł`/`ø` plus NFD diacritic removal and is used only for
reviewed alias lookup. There is no SQL alias list and no migration: matching works
because both saved profile cities and stored posting cities are normalized to the
same canonical display identity.

### Structured Greenhouse locations

`job-normalization.ts` accepts a Greenhouse pipe record only when it is a single
six-field record `office | street | postal | locality | country | region` with:

- no `;` multi-location separator and exactly six trimmed fields;
- office, locality, and country present, and at least street or postal present;
- a postal value matching a plausible letter-leading postcode pattern (at least
  one digit, e.g. `90765`, `CB2 1TN`, `M5V 2T6`; word-like values rejected);
- a locality that is not itself a postal/country token and whose inferred country,
  if any, matches the structured country (city-state localities such as Singapore
  or Monaco pass when the country matches);
- a resolvable structured country.

City comes only from the structured locality, canonicalized through
`canonicalizeCityName`; country comes only from the structured country. Region and
postal fields never become the city, and raw `location`/`source_location` stay
unchanged. A malformed or multi-location pipe string (anything containing `|`
that fails structured parsing) returns `city = null` while preserving the
country/text fallback (structured source country, location-country match, or
regional/unspecified title fallback). Bare unstructured labels such as
`DE Fürth 320` remain unresolved rather than being guessed. Structured locations
work under all workplace arrangements without changing workplace inference.

### Profile matching and reporting

- `search-profile.ts` canonicalizes every saved city and dedupes the list by
  `cityIdentityKey` (still bounded to 40 cities × 80 characters).
- `search-profile-match.ts` and `student-attribution.ts` compare cities through
  `cityIdentityKey`, so display explanations and the location attribution gate
  agree with the SQL equality check.
- Unresolved-country review semantics, `workplace_type = 'unknown'` behavior, and
  country-wide on-site/hybrid / remote-countrywide rules are unchanged;
  `source_country_code` is never substituted for a missing posting country.

## Repair path

`location-repair.ts` exposes `planLocationRepair(row)` (pure, idempotent) using
the real application normalizer:

- a structured Greenhouse location recomputes full location identity
  (`city`, `country`, `country_code`, `country_flag`) from the structured fields;
- any other row with a stored city canonicalizes only the city alias and keeps
  the stored country fields untouched;
- unresolved-country rows with no valid structured country return `null` and are
  left untouched.

`scripts/backfill-city-normalization.ts` (`pnpm run backfill-city-normalization`)
scans `raw_jobs` in id-ordered 500-row batches, prints scanned/affected/unchanged
counts plus sorted country and city transition summaries and up to 40
before/after samples, and writes nothing unless `--apply` is passed. Writes group
rows by exact payload and update in 500-id chunks, preserving canonical posting
IDs and tracker references. Re-running after apply plans zero changes.

## Verification

- Unit coverage: `city-identity.test.ts`, `city-identity-sql.test.ts`,
  `greenhouse-structured-location.test.ts`, `location-repair.test.ts`, and
  `job-normalization.test.ts` cover alias canonicalization/idempotency, unknown
  city diacritic separation, Nuremberg/Nürnberg saved-profile normalization and
  matching under simulated SQL equality semantics, all workplace modes, clean and
  polluted Fürth, structured Fürth plus non-German structured locations from a
  Germany-branded board, letter-leading postcodes, city-state localities,
  malformed/multi-location pipe fallback, unresolved Kosovo rows, alias-only
  repairs, and backfill idempotency.
- Production backfill applied before merge: scanned 23,326, affected 788,
  unchanged 22,538; all country transitions code-preserving (no fabricated
  Germany assignments, 37 city-only alias rows `∅→∅`); immediate post-apply dry
  run affected 0; probe `city = 'Nürnberg'` 20 and `city = 'Nuremberg'` 0; the
  Greenhouse Fürth row became `Fürth` / `Germany` / `DE`; unresolved-country rows
  remained untouched.
- Read-only RPC check after normalization: a saved `Nürnberg` profile matched the
  canonical Nürnberg rows while the pre-backfill `Nuremberg` spelling matched only
  the stale rows, confirming the repair closes the mismatch.

## Lesson

Normalize both sides of an equality match rather than teaching every query about
aliases, and keep alias folding scoped to a reviewed table so unknown places are
never collapsed by guesswork. Structured parsers should use only the field that
semantically carries each value, reject malformed records explicitly, and share
the same pure planner between ingestion and any repair script so stored rows
converge idempotently.
