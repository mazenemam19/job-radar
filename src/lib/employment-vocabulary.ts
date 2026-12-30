import type { JobEmploymentType } from "./types";

export interface VocabularyRule {
  term: string;
  pattern: RegExp;
}

export interface EmploymentRule extends VocabularyRule {
  type: JobEmploymentType;
}

export const WORKING_STUDENT_VOCABULARY: readonly VocabularyRule[] = [
  {
    term: "werkstudent_forms",
    pattern: /\bwerkstudent(?:(?:[:/_\*])?(?:innen|in)|en)?\b/iu,
  },
  {
    term: "werkstudentenstelle",
    pattern: /\bwerkstudent(?:en)?(?:stelle|stellen|tätigkeit|tätigkeiten|job)\b/iu,
  },
  {
    term: "werkstudierende_forms",
    pattern: /\bwerkstudierende(?:[:/_\*]?(?:r|n))?\b/iu,
  },
  {
    term: "working_student_separated",
    pattern: /\bworking[\s_-]+students?\b/iu,
  },
  {
    term: "workingstudent_compound",
    pattern: /\bworkingstudents?\b/iu,
  },
  {
    term: "student_worker",
    pattern: /\bstudent[\s_-]+workers?\b/iu,
  },
  {
    term: "student_employee",
    pattern: /\bstudent[\s_-]+employees?\b/iu,
  },
];

export const UNCERTAIN_ASSISTANT_VOCABULARY: readonly VocabularyRule[] = [
  {
    term: "studentische_hilfskraft",
    pattern:
      /\bstudentisch\w*\s*(?:(?:\/|\s+oder\s+)\s*wissenschaftlich\w*\s+)?hilfskr(?:a|ä)ft\w*/iu,
  },
  {
    term: "wissenschaftliche_hilfskraft",
    pattern:
      /\bwissenschaftlich\w*\s*(?:(?:\/|\s+oder\s+)\s*studentisch\w*\s+)?hilfskr(?:a|ä)ft\w*/iu,
  },
  {
    term: "hiwi",
    pattern: /\bhiwi\b/iu,
  },
];

export const OTHER_EMPLOYMENT_RULES: readonly EmploymentRule[] = [
  {
    type: "part_time",
    term: "part_time",
    pattern: /\b(part[ -]?time|teilzeit)\b/i,
  },
  {
    type: "full_time",
    term: "full_time",
    pattern: /\b(full[ -]?time|vollzeit)\b/i,
  },
  {
    type: "internship",
    term: "internship",
    pattern: /\b(internship|intern|praktikum|praktikant(?:in)?)\b/i,
  },
  {
    type: "mini_job",
    term: "mini_job",
    pattern: /\b(mini[ -]?job|minijob)\b/i,
  },
  {
    type: "apprenticeship",
    term: "apprenticeship",
    pattern: /\b(apprentice(?:ship)?|ausbildung|trainee program)\b/i,
  },
  {
    type: "contract",
    term: "contract",
    pattern: /\b(contract(?:or)?|fixed[ -]term contract)\b/i,
  },
  {
    type: "temporary",
    term: "temporary",
    pattern: /\b(temporary|befristet)\b/i,
  },
  {
    type: "freelance",
    term: "freelance",
    pattern: /\b(freelance|freiberuflich)\b/i,
  },
];

export const EMPLOYMENT_TYPE_ORDER: readonly JobEmploymentType[] = [
  "working_student",
  "part_time",
  "full_time",
  "internship",
  "mini_job",
  "apprenticeship",
  "contract",
  "temporary",
  "freelance",
];

const ROLE_LABEL_PATTERN =
  /^\s*(?:position|role|job\s*title|title|stellenbezeichnung|berufsbezeichnung)\s*[:\-–—]\s*(.+)$/i;

const MARKDOWN_HEADING_PATTERN = /^#{1,6}\s+(.+)$/;
const HTML_HEADING_PATTERN = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi;
const ROLE_LABEL_MAX_LINE_INDEX = 12;
const MAX_ROLE_HEADING_CHARS = 90;
const NON_ROLE_HEADING_PATTERN =
  /\b(?:you|your|we|our|us|will|would|can|could|should|must|are|is|am|be|been|being|have|has|had|join|looking|benefits?|perks?|about|responsibilities|requirements?|qualifications|tasks|what|who|why|how|wir|uns|unser\w*|euer\w*|dein\w*|deine\w*|du|dich|dir|werden|wird|sind|ist|haben|hat|bekommst|bietest|suchst|betreuung|unterstützung)\b/i;

function cleanHeadingText(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isPlausibleRoleHeading(text: string): boolean {
  if (!text || text.length > MAX_ROLE_HEADING_CHARS) return false;
  if (/[.!?;]/.test(text)) return false;
  return !NON_ROLE_HEADING_PATTERN.test(text);
}

function addHeading(headings: Set<string>, value: string | undefined): boolean {
  const text = cleanHeadingText(value ?? "");
  if (!isPlausibleRoleHeading(text)) return false;
  headings.add(text);
  return true;
}

function collectHtmlHeadings(description: string, headings: Set<string>): void {
  for (const match of description.matchAll(HTML_HEADING_PATTERN)) {
    addHeading(headings, match[1]);
  }
}

function collectLineHeadings(description: string, headings: Set<string>): void {
  const lines = description.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = cleanHeadingText(lines[index]);
    if (!line) continue;
    const markdown = line.match(MARKDOWN_HEADING_PATTERN);
    if (markdown?.[1]) {
      addHeading(headings, markdown[1]);
      continue;
    }
    if (index > ROLE_LABEL_MAX_LINE_INDEX) continue;
    const labeled = line.match(ROLE_LABEL_PATTERN);
    if (labeled?.[1]) addHeading(headings, labeled[1]);
  }
}

export function extractRoleHeadings(description: string): string[] {
  if (!description) return [];
  const headings = new Set<string>();
  collectHtmlHeadings(description, headings);
  collectLineHeadings(description, headings);
  return [...headings];
}

export function stripExtractedRoleHeadings(description: string, roleHeadings: string[]): string {
  if (!description || roleHeadings.length === 0) return description;
  const accepted = new Set(roleHeadings);
  const keptLines: string[] = [];
  for (const rawLine of description.split(/\r?\n/)) {
    const line = cleanHeadingText(rawLine);
    const markdown = line.match(MARKDOWN_HEADING_PATTERN);
    const labeled = line.match(ROLE_LABEL_PATTERN);
    const headingValue = markdown?.[1]
      ? cleanHeadingText(markdown[1])
      : labeled?.[1]
        ? cleanHeadingText(labeled[1])
        : null;
    if (headingValue && accepted.has(headingValue)) continue;
    keptLines.push(rawLine);
  }
  return keptLines
    .join("\n")
    .replace(HTML_HEADING_PATTERN, (full, inner: string) =>
      accepted.has(cleanHeadingText(inner)) ? " " : full,
    );
}
