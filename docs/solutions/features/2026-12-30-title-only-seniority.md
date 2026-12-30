---
date: 2026-12-30
category: features
tags: [seniority, scoring, attribution, student, filtering]
files:
  [
    src/lib/scoring.ts,
    src/lib/student-attribution.ts,
    src/lib/student-attribution-report.ts,
    src/lib/__tests__/scoring.test.ts,
    src/lib/__tests__/dashboard-route.test.ts,
    src/lib/__tests__/student-attribution.test.ts,
    src/lib/__tests__/student-attribution-report.test.ts,
    src/lib/__tests__/student-attribution-seniority.test.ts,
  ]
---

# Seniority eligibility gate derives from the job title only

## Problem

`getMatchedLevels` concatenated `job.title` and `job.description` before matching
junior/mid/senior/staff keywords. In the frozen 41-row `working_student` cohort, six
postings failed seniority when the rule searched title and description together but zero
failed the same rule against title alone: explicit student roles were vetoed because
their descriptions mentioned senior employees, leads, staff, architects, or reporting
lines. This was a precision defect; fixing it did not rescue those 41 jobs because all
already failed required and skill gates.

## Design

`getMatchedLevels` in `src/lib/scoring.ts` now matches `job.title` only (the role
heading). The seniority eligibility veto, display badge, and attribution evidence
(`matchedSeniorityLevels`, `gates.exact_seniority.matchedTerms`) all use those
title-level matches.

- Explicit working-student/Werkstudent titles pass when only descriptions mention
  `senior`, `staff`, `lead`, `architect`, or managers of those levels.
- Genuine unselected seniority titles (`Senior Engineer`, `Staff Engineer`, `Lead`,
  `Principal Architect`, `Head`, `Director`, `Senior Staff Engineer`) still fail.
- Unlabelled titles retain their pass behavior; selected junior/mid titles are
  unchanged.
- No student exemption was added to required keywords, exclusions, meaningful skills,
  global gates, or scoring. Gate order and attribution shape are unchanged:
  `quick_required → quick_skill → exact_seniority → title_exclusions →
  meaningful_required → blacklist → meaningful_skills → global_region`.
- Employment vocabulary (D1), required keywords, exclusions, meaningful-skill matching,
  global gates, scoring/Gemini logic, location semantics, and persistence are untouched.

## Frozen cohort evidence

- **41-row working-student cohort:** independent `exact_seniority` failures 6 → 0
  (total 179 → 173); all other independent counts unchanged (`quick_required 41`,
  `quick_skill 39`, `title_exclusions 11`, `meaningful_required 41`,
  `meaningful_skills 41`); sequential unchanged. All six transitioned rows
  (`fixture-job-1`, `-2`, `-12`, `-13`, `-14`, `-15`) keep their common
  required/skill/title-exclusion failures.
- **485-row location cohort:** independent `exact_seniority` failures 34 → 0 (total
  1837 → 1803), other independent counts unchanged; sequential `exact_seniority` 20 → 0
  and `passed`/report `pre_gemini` 7 → 27. Newly admitted rows are
  `fixture-job-1456`–`fixture-job-1475` (20) plus existing `fixture-job-1479`–`-1485`
  (7).

## Verification

New `student-attribution-seniority.test.ts` plus updates to `scoring.test.ts`,
`student-attribution.test.ts`, `student-attribution-report.test.ts`, and
`dashboard-route.test.ts` cover explicit student/unlabelled titles with description
mentions, unselected seniority titles still failing, selected junior/mid unchanged,
adversarial title/description conflicts resolving by title, frozen cohort transitions,
and the unchanged attribution gate order.

## Lesson

A keyword gate that searches free-text descriptions will pick up incidental comparisons
and reporting-line language. Keep eligibility decisions anchored to the role heading,
and share that exact evidence with scoring badges and attribution reports so diagnostics
describe the same decision the filter makes.
