import { describe, expect, it } from "vitest";
import { planStudentSourceCuration, type CompanyCurationRow } from "../student-source-curation";

function company(id: string, name: string, isActive = true): CompanyCurationRow {
  return { id, name, is_active: isActive };
}

describe("planStudentSourceCuration", () => {
  it("keeps evidence-backed student sources and pauses unrelated active sources", () => {
    const result = planStudentSourceCuration({
      companies: [
        company("generic", "Stripe"),
        company("auto", "AUTO1 Group"),
        company("fau", "FAU Jobs"),
        company("old", "Old employer", false),
      ],
      studentSourceNames: ["AUTO1 Group", null, "  ", " AUTO1 Group "],
      nativeStudentSourceNames: ["FAU Jobs"],
    });

    expect(result).toEqual({
      focusedNames: ["AUTO1 Group", "FAU Jobs"],
      activeFocusedIds: ["auto", "fau"],
      pauseIds: ["generic"],
      previousActiveCount: 3,
      nextActiveCount: 2,
    });
  });

  it("does not reactivate a previously paused source even when relevant", () => {
    const result = planStudentSourceCuration({
      companies: [
        company("paused-relevant", "Paused Employer", false),
        company("active-generic", "Generic Employer"),
      ],
      studentSourceNames: ["Paused Employer"],
      nativeStudentSourceNames: [],
    });

    expect(result.activeFocusedIds).toEqual([]);
    expect(result.pauseIds).toEqual(["active-generic"]);
    expect(result.previousActiveCount).toBe(1);
    expect(result.nextActiveCount).toBe(0);
  });

  it("refuses an unexpectedly broad curation", () => {
    const companies = Array.from({ length: 41 }, (_, index) =>
      company(`id-${index}`, `Student Employer ${index}`),
    );

    expect(() =>
      planStudentSourceCuration({
        companies,
        studentSourceNames: companies.map((entry) => entry.name),
        nativeStudentSourceNames: [],
      }),
    ).toThrow("Focused curation would keep 41 active sources; maximum is 40");
  });
});
