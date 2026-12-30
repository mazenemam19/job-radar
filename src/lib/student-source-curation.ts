export const MAX_FOCUSED_ACTIVE_SOURCES = 40;

export interface CompanyCurationRow {
  id: string;
  name: string;
  is_active: boolean;
}

export interface StudentSourceCurationInput {
  companies: CompanyCurationRow[];
  studentSourceNames: Array<string | null>;
  nativeStudentSourceNames: string[];
}

export interface StudentSourceCuration {
  focusedNames: string[];
  activeFocusedIds: string[];
  pauseIds: string[];
  previousActiveCount: number;
  nextActiveCount: number;
}

export function planStudentSourceCuration({
  companies,
  studentSourceNames,
  nativeStudentSourceNames,
}: StudentSourceCurationInput): StudentSourceCuration {
  const normalizedNames = [...studentSourceNames, ...nativeStudentSourceNames]
    .filter((name): name is string => typeof name === "string" && name.trim().length > 0)
    .map((name) => name.trim());
  const focusedNames = [...new Set(normalizedNames)].sort((a, b) => a.localeCompare(b));
  const focusedSet = new Set(focusedNames);
  const activeFocusedIds = companies
    .filter((company) => company.is_active && focusedSet.has(company.name))
    .map((company) => company.id)
    .sort();

  if (activeFocusedIds.length > MAX_FOCUSED_ACTIVE_SOURCES) {
    throw new Error(
      `Focused curation would keep ${activeFocusedIds.length} active sources; maximum is ${MAX_FOCUSED_ACTIVE_SOURCES}`,
    );
  }

  const pauseIds = companies
    .filter((company) => company.is_active && !focusedSet.has(company.name))
    .map((company) => company.id)
    .sort();
  const previousActiveCount = companies.filter((company) => company.is_active).length;

  return {
    focusedNames,
    activeFocusedIds,
    pauseIds,
    previousActiveCount,
    nextActiveCount: previousActiveCount - pauseIds.length,
  };
}
