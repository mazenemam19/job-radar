---
date: 2026-12-30
category: bugs
tags: [smartrecruiters, parsing, hydration, ats, cron, warnings]
files:
  [
    src/lib/sources/ats/smart-recruiters.ts,
    src/lib/sources/ats/known-jobs.ts,
    src/types/api.ts,
    src/lib/__tests__/smart-recruiters.test.ts,
    src/lib/__tests__/smart-recruiters-failures.test.ts,
    src/lib/__tests__/smart-recruiters-fallback.test.ts,
    src/lib/__tests__/smart-recruiters-selection.test.ts,
    src/lib/__tests__/smart-recruiters-fixtures.ts,
  ]
---

# SmartRecruiters descriptions were blank because parsing read the wrong section field

## Symptom

A complete paginated read at `2026-12-29T22:53Z` found 1,545/1,545 SmartRecruiters
`raw_jobs.description` values empty. Job postings existed with titles, URLs, and
metadata, but downstream matching and the 2,000-character analysis windows saw no
role or qualification text.

## Root cause

The fetcher read `jobAd.sections.jobDescription.content`, while the documented
SmartRecruiters `JobAdSection` object exposes `title` and `text`. Three failure modes
combined:

1. The strict response type encoded the wrong field (`content`), so the parser looked
   up a property that live payloads do not have.
2. Schema-valid detail payloads with missing or all-blank section text were treated as
   successful hydration and wrote blank descriptions.
3. Null/failed detail responses were silently dropped while the source still reported
   `ok: true`, hiding both a total parse failure and partial-network failures.

## Fix

`src/lib/sources/ats/smart-recruiters.ts`:

- **Parsing** — strict `JobAdSection` `{ title, text }` types; extracts sections in
  priority order `jobDescription` → `qualifications` → `additionalInformation` →
  `companyDescription`, preserving section labels (or canonical fallbacks), stripping
  HTML, and joining with blank lines so role/qualification evidence lands before
  company boilerplate in downstream windows. Any non-`{ title, text }` section shape is
  a `schema` failure; no nonblank text at all is `blank`.
- **List validation** — the list response must have an array `content` whose entries
  carry `id`, `name`, and `ref`; an invalid list returns `ok: false` with
  `Invalid SmartRecruiters list response shape` and prevents all detail fetches.
- **Hydration failure matrix** — every detail failure classifies as one of:

  | Reason    | Condition |
  | --------- | --------- |
  | `network` | `safeFetch` returns null (timeout/abort) or an exception after abort |
  | `http`    | non-2xx response (404, final 429, 5xx) |
  | `json`    | HTML 200, non-JSON, malformed JSON, body-read exception without abort |
  | `schema`  | missing/malformed `jobAd`, `sections`, or section fields |
  | `blank`   | valid shape but missing/all-blank section text |

  `blankInvalid` counts `schema + blank`; all failures count in `failed`.
- **Fallback** — valid nonblank text is remembered through the canonical seam in
  `known-jobs.ts` (`smartRecruitersDescriptionKey(slug, providerId, url)` built on
  `canonicalPostingId`, bounded to 5,000 entries). On a detail failure, prior nonblank
  text is retained with current list metadata and counted `staleFallback`; otherwise the
  posting is omitted and counted `deferred`. Blank output never replaces known nonblank
  text. If a batch has listings but nothing hydrated or stale, the fetcher returns
  `ok: false` with `SmartRecruiters hydration failed for all N listed postings`.
- **Observability** — aggregate warnings via `FetcherResult.warnings` / cron health:
  `SmartRecruiters hydration: listed=… hydrated=… staleFallback=… failed=… deferred=…
  blankInvalid=… (http=… network=… json=… schema=… blank=…)`, plus a stale-fallback note.
- **Employment type objects** — `typeOfEmployment` accepts a string or `{ id, label }`
  and normalizes via `.label` so live full-time objects map through the employment-type
  normalizer.
- **Scope** — first-page enumeration and request ceilings stay unchanged; no TTL cache,
  pagination expansion, or candidate-based hydration.

## Verification

- Unit tests cover live-shaped section parsing (`text`, order, labels, HTML removal),
  blank/missing sections, 404, final 429, timeout/abort, HTML 200, malformed JSON,
  valid-but-empty JSON, list failure preventing details, all-failed batch unhealthy,
  stale fallback keeping prior nonblank text with current metadata, and a parsed posting
  passing `selectPreGeminiCandidates` with role text in the first 2,000 characters.
- Bounded read-only Lendi canary (3 requests): list 200, 2 details 200, fetcher
  `ok: true`, descriptions ~10.5k chars each, label order Job Description →
  Qualifications → Additional Information → Company Description, first 2,000 chars
  starting with `Job Description` and containing no HTML.

## Lesson

Contract field names in strict response types must be verified against a live payload
before trusting a green schema check; silent blank hydration needs an explicit failure
classification, per-reason counts, and an all-failed batch that reports `ok: false`.
