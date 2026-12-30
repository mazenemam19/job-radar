import type { RawJob } from "./types";

export function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ");
}

export function getQuickCandidateMatches(text: string, terms: string[]): string[] {
  return terms.filter((term) => {
    const normalizedTerm = normalizeText(term).trim();
    return normalizedTerm.length > 0 && text.includes(normalizedTerm);
  });
}

export function hasQuickCandidate(text: string, terms: string[]): boolean {
  return getQuickCandidateMatches(text, terms).length > 0;
}

/**
 * A fast, deliberately broad candidate check before the regex-heavy exact
 * gates. Any exact word-boundary match remains a substring after whitespace
 * normalization, so this cannot discard a job that the exact gates would pass.
 */
export function passesQuickTextCandidate(
  job: RawJob,
  requiredTerms: string[],
  skillTerms: string[],
): boolean {
  const combinedText = normalizeText(`${job.title} ${job.description} ${job.location}`);
  const description = normalizeText(job.description);
  const hasRequiredTerm =
    requiredTerms.length === 0 || hasQuickCandidate(combinedText, requiredTerms);

  return hasRequiredTerm && hasQuickCandidate(description, skillTerms);
}
