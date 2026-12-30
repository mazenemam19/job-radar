import { expect, it } from "vitest";
import { fixtureAuditLabels, makeArbeitnowJob } from "./fixtures/arbeitnow-evaluation/fixture";
import { fixtureQueryMetadata } from "./fixtures/arbeitnow-evaluation/fixture-query";
import { buildFixtureReport } from "./fixtures/arbeitnow-evaluation/build-report";
import type { ArbeitnowAuditLabelInput } from "../arbeitnow-evaluation-types";

it("reports title/provider/body evidence distinctions and manual audit counts", () => {
  const report = buildFixtureReport();
  expect(report.evidence.byWorkingStudentEvidence).toEqual({
    assistant_role_uncertain: 0,
    body_only_uncertain: 1,
    none: 4,
    provider_metadata_confirmed: 0,
    stored_tag_provider_presumed: 1,
    title_or_heading_confirmed: 5,
  });
  expect(report.evidence.byEvidenceSource).toEqual({
    assistant_uncertain: 0,
    body_uncertain: 1,
    none: 4,
    provider_metadata: 1,
    title_or_heading: 5,
  });
  expect(report.evidence.signalCounts).toEqual({
    storedTaggedWorkingStudent: 6,
    titleMatched: 5,
    bodyOnlyMatched: 1,
    assistantMatched: 0,
  });
  expect(report.evidence.distinctions).toEqual({
    titleExplicitStudentRoles: 5,
    providerStoredTagPresumedStudentRoles: 1,
    uncertainBodyStudentLabels: 1,
    uncertainAssistantLabels: 0,
    broadInternshipsOrPartTimeWithoutConfidentStudentEvidence: 1,
    noStudentEvidence: 3,
    confidentStudentRoles: 6,
    broadInternshipsOrPartTimeAnyEvidence: 1,
  });
  expect(report.audit.sampleLimit).toBe(50);
  expect(report.audit.totalEligible).toBe(11);
  expect(report.audit.sampleCount).toBe(11);
  expect(report.audit.sampleTruncated).toBe(false);
  expect(report.audit.labelsProvided).toBe(fixtureAuditLabels.length);
  expect(report.audit.labelsApplied).toBe(fixtureAuditLabels.length);
  expect(report.audit.labelsTruncated).toBe(false);
  expect(report.audit.manual).toMatchObject({
    labeledCount: 6,
    confirmedCount: 2,
    uncertainCount: 2,
    broadCount: 1,
    rejectedCount: 1,
  });
  expect(report.audit.manual.precision).toBeCloseTo(2 / 3, 5);
  expect(report.audit.manual.uncertainFraction).toBeCloseTo(2 / 6, 5);
  expect(report.audit.manual.countsByLabel).toEqual({
    confirmed_student_title: 1,
    confirmed_student_provider: 1,
    uncertain_student_body: 1,
    broad_internship_part_time: 1,
    not_student: 1,
    needs_review: 1,
  });
  const titleSample = report.audit.sample.find((item) => item.jobId === "j-title-de");
  expect(titleSample).toMatchObject({
    slug: "working-student-frontend-1001",
    canonicalCity: "Nürnberg",
    countryCode: "DE",
    effectiveFresh: true,
    workingStudentEvidenceCategory: "title_or_heading_confirmed",
    manualLabel: "confirmed_student_title",
  });
});

it("counts resolved DE, unresolved country, and Erlangen-Nuremberg region using canonical city identity", () => {
  const report = buildFixtureReport();
  expect(report.regions.fetched).toEqual({
    total: 11,
    resolvedDe: 10,
    unresolvedCountry: 1,
    otherResolvedCountry: 0,
    byCountry: { DE: 10, unresolved: 1 },
    erlangenNuremberg: {
      canonicalCities: ["Erlangen", "Nürnberg", "Fürth", "Buckenhof"],
      resolvedDeRegional: 7,
      unresolvedCountryRegional: 1,
      otherCountryRegional: 0,
      byCanonicalCityResolvedDe: {
        Buckenhof: 0,
        Erlangen: 2,
        Fürth: 1,
        Nürnberg: 4,
      },
    },
  });
  expect(report.regions.effectiveFresh).toEqual({
    total: 10,
    resolvedDe: 9,
    unresolvedCountry: 1,
    otherResolvedCountry: 0,
    byCountry: { DE: 9, unresolved: 1 },
    erlangenNuremberg: {
      canonicalCities: ["Erlangen", "Nürnberg", "Fürth", "Buckenhof"],
      resolvedDeRegional: 6,
      unresolvedCountryRegional: 1,
      otherCountryRegional: 0,
      byCanonicalCityResolvedDe: {
        Buckenhof: 0,
        Erlangen: 2,
        Fürth: 1,
        Nürnberg: 3,
      },
    },
  });
  const locationStage = report.profiles[0].stages.find(
    (item) => item.key === "after_location_filter",
  );
  expect(locationStage?.breakdowns?.byCountry).toEqual({ DE: 9, unresolved: 1 });
  expect(report.profiles[0].preGemini).toMatchObject({
    total: 10,
    resolvedDe: 9,
    unresolvedCountry: 1,
    regionalResolvedDe: 6,
  });
});

it("preserves distinct employer/title counts and exact conservative duplicate candidates", () => {
  const report = buildFixtureReport();
  expect(report.distinctCounts).toEqual({
    fetchedRows: 11,
    distinctEmployers: 10,
    distinctTitles: 7,
    distinctEmployerTitlePairs: 10,
    distinctEmployerTitleCanonicalCityKeys: 10,
    exactKeyEligibleRows: 11,
    missingCompanyRows: 0,
    missingTitleRows: 0,
    missingCityRows: 0,
  });
  expect(report.duplicates.policy).toEqual({
    fuzzyMerge: false,
    autoDelete: false,
    claimsAllSimilaritiesAreDuplicates: false,
  });
  expect(report.duplicates.olderOverlapReference).toEqual({
    count: 39,
    role: "lower_bound_snapshot_not_merge_target",
  });
  expect(report.duplicates.internalDuplicateGroups).toHaveLength(1);
  expect(report.duplicates.internalDuplicateCandidateCount).toBe(2);
  expect(report.duplicates.crossSourceDuplicateCandidateGroupCount).toBe(2);
  expect(report.duplicates.crossSourceArbeitnowJobCount).toBe(3);
  const acmeGroup = report.duplicates.crossSourceDuplicateCandidateGroups.find(
    (group) => group.normalizedCompany === "acme gmbh",
  );
  expect(acmeGroup?.canonicalCity).toBe("Nürnberg");
  expect(acmeGroup?.arbeitnowJobs.map((item) => item.id)).toEqual([
    "j-title-de",
    "j-title-de-dup-internal",
  ]);
  expect(acmeGroup?.comparisonJobs).toHaveLength(1);
  expect(acmeGroup?.primaryEmployerAtsPresent).toBe(true);
  expect(acmeGroup?.primaryEmployerAtsJobs[0]).toMatchObject({
    id: "cmp-greenhouse-acme",
    atsType: "greenhouse",
    isPrimaryEmployerAts: true,
  });
  expect(acmeGroup?.alternateLinks).toEqual([
    "https://boards.greenhouse.io/acme/jobs/1001",
    "https://www.arbeitnow.com/jobs/companies/acme-gmbh/working-student-frontend-1001",
    "https://www.arbeitnow.com/jobs/companies/acme-gmbh/working-student-frontend-1001b",
  ]);
  expect(acmeGroup?.note).toBe("exact_key_candidate_only_not_confirmed_syndication");
  const etaGroup = report.duplicates.crossSourceDuplicateCandidateGroups.find(
    (group) => group.normalizedCompany === "eta gmbh",
  );
  expect(etaGroup?.primaryEmployerAtsPresent).toBe(false);
  expect(etaGroup?.comparisonJobs[0]).toMatchObject({
    atsType: "remoteok",
    isPrimaryEmployerAts: false,
  });
});

it("summarizes cohort decision inputs and separate raw/student/region fractions", () => {
  const report = buildFixtureReport();
  expect(report.decisionSummary).toMatchObject({
    primaryProfileLabel: "germany_pilot_defaults",
    confirmedDeStudentCompatiblePreGemini: {
      rawJobCount: 4,
      distinctSlugCount: 4,
      distinctExactKeyCount: 3,
      hasAny: true,
    },
    uncertainBodyStudentPreGeminiCount: 1,
    nonStudentGermanyFrontendPreGemini: {
      resolvedDePreGeminiCount: 9,
      nonStudentCount: 4,
      broadInternshipPartTimeCount: 1,
      distinctExactKeyCount: 4,
      valueJustification: "owner_decision_required",
    },
    ownerDecision: {
      required: true,
      options: ["continue", "stop_expansion"],
      automatedDecision: null,
    },
    olderOverlapReference: {
      count: 39,
      role: "lower_bound_snapshot_not_merge_target",
    },
  });
  expect(
    report.decisionSummary.confirmedDeStudentCompatiblePreGemini.candidates.map(
      (candidate) => candidate.jobId,
    ),
  ).toEqual(["j-date-unknown", "j-provider-de", "j-title-de", "j-title-de-dup-internal"]);
  expect(
    report.decisionSummary.confirmedDeStudentCompatiblePreGemini.candidates.map(
      (candidate) => candidate.evidenceCategory,
    ),
  ).toEqual([
    "title_or_heading_confirmed",
    "stored_tag_provider_presumed",
    "title_or_heading_confirmed",
    "title_or_heading_confirmed",
  ]);
  expect(report.fractions.confirmedDeStudentCompatiblePreGemini).toEqual({
    count: 4,
    ofFetched: 4 / 11,
    ofEffectiveFresh: 4 / 10,
    ofResolvedDe: 4 / 10,
  });
  expect(report.fractions.regionalResolvedDe).toEqual({
    count: 7,
    ofFetched: 7 / 11,
    ofEffectiveFresh: 7 / 10,
    ofResolvedDe: 7 / 10,
  });
  expect(report.fractions.titleExplicitStudentRoles.count).toBe(5);
  expect(report.fractions.uncertainBodyStudentLabels.count).toBe(1);
});

it("caps audit samples and labels at 50 per source", () => {
  const manyJobs = Array.from({ length: 55 }, (_, index) =>
    makeArbeitnowJob({
      id: `bulk-${String(index).padStart(2, "0")}`,
      url: `https://www.arbeitnow.com/jobs/companies/bulk/bulk-${index}`,
      fetched_at: `2026-12-28T${String(index % 24).padStart(2, "0")}:00:00.000Z`,
    }),
  );
  const manyLabels: ArbeitnowAuditLabelInput[] = manyJobs.map((job, index) => ({
    jobId: job.id,
    label: index % 2 === 0 ? "not_student" : "confirmed_student_title",
  }));
  const report = buildFixtureReport({
    jobs: manyJobs,
    comparisonJobs: [],
    auditLabels: manyLabels,
    query: { ...fixtureQueryMetadata, jobsLoaded: manyJobs.length },
  });
  expect(report.audit.totalEligible).toBe(55);
  expect(report.audit.sampleLimit).toBe(50);
  expect(report.audit.sampleCount).toBe(50);
  expect(report.audit.sampleTruncated).toBe(true);
  expect(report.audit.labelsProvided).toBe(55);
  expect(report.audit.labelsApplied).toBe(50);
  expect(report.audit.labelsTruncated).toBe(true);
  expect(report.audit.sample.every((item) => item.manualLabel !== null)).toBe(true);
  expect(report.audit.manual.labeledCount).toBe(50);
});
