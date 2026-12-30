---
date: 2026-12-30
category: features
tags: [employment, working_student, normalization, evidence, student, backfill]
files:
  [
    src/lib/employment-vocabulary.ts,
    src/lib/employment-evidence.ts,
    src/lib/job-normalization.ts,
    src/lib/student-attribution.ts,
    src/lib/student-attribution-types.ts,
    src/lib/student-attribution-report.ts,
    scripts/backfill-employment-evidence.ts,
    src/lib/__tests__/employment-evidence.test.ts,
    src/lib/__tests__/fixtures/employment-evidence/golden-cases.json,
    src/lib/__tests__/job-normalization.test.ts,
    src/lib/__tests__/student-attribution.test.ts,
    src/lib/__tests__/student-attribution-report.test.ts,
  ]
---

# Employment evidence: separating provider, title/heading, and body sources

## Problem

`working_student` already existed end-to-end, but inference joined provider metadata,
titles, and full descriptions into one text match. At `2026-12-29T23:14:32.868Z`,
26/190 tagged rows were description-only; the recent 41-row cohort contained five Alpine
Eagle junior-engineering roles and one explicit Praktikum whose only working-student
signal was body boilerplate about working students on the team, while 35/41 had actual
working-student titles. Precision required strong provider/title evidence to tag a role
and body-only mentions to stay uncertain and auditable.

## Design

`src/lib/employment-vocabulary.ts` is the single table-driven vocabulary and
`src/lib/employment-evidence.ts` classifies from three separate sources:
`provider_metadata`, `title_or_heading`, and `body`.

- **Title/role headings:** title plus markdown (`#`), HTML (`<h1>`–`<h6>`), and
  role-field labels (`Position`, `Role`, `Job Title`, `Title`, `Stellenbezeichnung`,
  `Berufsbezeichnung`) in the first 12 lines. Candidate headings must be ≤ 90
  characters, contain no `.!?;`, and reject sentence/clause words (English and German
  `you/your/we/our/will/benefits/responsibilities/...`, `wir/uns/unser.../Betreuung/
  Unterstützung`, etc.). Accepted headings are stripped from the body source so a
  heading match is not double-counted as body evidence; rejected headings fall through
  to body-only evidence.
- **Vocabulary:** `Werkstudent` forms (`:in`, `/in`, `*in`, `en`),
  `Werkstudentenstelle`/`Werkstudententätigkeit`/`Werkstudentenjob`,
  `Werkstudierende:r` forms, `working student`/`working-student`/`working_student`,
  `Workingstudent`, `student worker`, `student employee`. Uncertain assistant terms:
  `studentische Hilfskraft`, `wissenschaftliche Hilfskraft`, combined slash/oder form,
  and `HiWi`. Other employment types (`part_time`, `full_time`, `internship`,
  `mini_job`, `apprenticeship`, `contract`, `temporary`, `freelance`) remain table-driven
  across all sources; `working_student` is ordered first in the multi-label result.
- **Evidence categories:** `provider_metadata_confirmed` and
  `title_or_heading_confirmed` are confident and tag `working_student`.
  `body_only_uncertain` records body matches without promoting; `assistant_role_uncertain`
  keeps Hilfskraft/HiWi roles untagged unless contract status is explicit.
  `stored_tag_provider_presumed` is the reconciliation category for an existing stored
  `working_student` tag with no local title/body signal (confident so the stored tag is
  preserved instead of pretending provider metadata was observed); `none` otherwise.
  Body-only text never promotes `working_student`, multi-label alternatives such as
  `Werkstudent:in / Praktikant:in` yield both `working_student` and `internship`, and
  generic Teilzeit, mandatory/full-time `Praktikum`, or Praktikum alone do not become
  working-student evidence.

## Integration

- `job-normalization.ts` `inferEmploymentTypes(providerMetadata?, title?, description?)`
  delegates to `classifyEmploymentEvidence`, preserving callers that pass provider
  labels separately from title/description.
- `student-attribution.ts` exposes `workingStudentEvidence` on each
  `StudentEvidenceSnapshot` (`category`, `confident`, `source`, `matches`,
  `bodyOnlyMatches`, `assistantRoleMatches`, `roleHeadings`,
  `storedTaggedWorkingStudent`).
- `student-attribution-report.ts` adds `byWorkingStudentEvidence`,
  `workingStudentConfidentCohort` (tagged rows with `confident` evidence), and
  `evidenceProvenance.studentConfidenceEvidence =
  "employment-evidence.classifyStoredEmploymentEvidence"`. Report JSON still excludes
  settings arrays, Gemini keys, and user/profile identifiers.

## Repair path

`scripts/backfill-employment-evidence.ts` (package script
`pnpm run backfill-employment-evidence`) scans `raw_jobs` in id-ordered batches and reuses
`classifyStoredEmploymentEvidence` — no duplicated SQL term list. It defaults to a dry
run, requires `--apply` to write reconciled `employment_types` in 500-row chunks, skips
rows containing unrecognized employment-type strings (`skippedUnknown`) instead of
dropping them, and prints scanned/changed/removed/added counts, per-category counts, and
sample changes. The reconciliation is idempotent.

## Verification

Frozen cohorts: the 41-row cohort tags 41 with evidence 41
`title_or_heading_confirmed`; the 485-row cohort evidence breakdown is
`title_or_heading_confirmed: 481`, `stored_tag_provider_presumed: 1`,
`none: 3` (sum 485), with `provider_metadata_confirmed`/`body_only_uncertain`/
`assistant_role_uncertain` at 0, stored tags 97, and confident tagged cohort 97.
Required-keyword, meaningful-skill, scoring/Gemini, seniority, and location outcomes are
unchanged.

Golden fixtures cover all vocabulary variants, multi-label alternatives, assistant
roles, mandatory Praktikum, explicit Praktikum with a future Werkstudent option, generic
Teilzeit, junior-role boilerplate, the five Alpine Eagle patterns kept body-only,
provider-vs-title-vs-body evidence, role-heading extraction, negative headings
(`## Benefits for working students`, `## Working students on our team`,
`Role: You will work with working students`,
`Tätigkeit: Betreuung von Werkstudent:innen`), and stored-tag reconciliation/idempotency.

Read-only production precision audit (no DB writes): 50 of 190 stored tagged
`working_student` rows sampled → 47 title/heading-confirmed (94%), 3 body-only uncertain
real false positives (future Werkstudent option, "internships and working student roles"
boilerplate, "previous internship or working student experience"); recent 500-row scan →
16 title/heading-confirmed working-student titles, 1 body-only uncertain
(`Schülerpraktikant`), 3 assistant-role FAU rows kept untagged.

## Lesson

Keep evidence provenance separate from the canonical employment enum: strong title or
provider evidence can tag confidently, while body-only mentions stay visible as uncertain
instead of turning boilerplate into labels. Reuse the same classifier for writes,
reports, and any repair script so stored tags and audited evidence cannot drift.
