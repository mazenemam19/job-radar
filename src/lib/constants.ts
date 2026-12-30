import type { ATSType, JobMode, TrackerStatus } from "./types";

export const VALID_ATS: ATSType[] = [
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "teamtailor",
  "breezy",
  "smartrecruiters",
  "bamboohr",
  "remotive",
  "remoteok",
  "himalayas",
  "arbeitnow",
  "weworkremotely",
  "workingnomads",
  "fau",
];

/**
 * Options for the ATS-type <select> on the public submit form: value, display
 * label, and the slug-format hint shown once that ATS is picked. Extracted
 * from src/app/submit/page.tsx (react-component-architecture: constants
 * always move out of component files, regardless of reuse count).
 */
export const ATS_TYPES: { value: ATSType; label: string; slug_hint: string }[] = [
  {
    value: "greenhouse",
    label: "Greenhouse",
    slug_hint: 'Your Greenhouse board token (e.g. "acmecorp")',
  },
  { value: "lever", label: "Lever", slug_hint: 'Your Lever company slug (e.g. "acme")' },
  { value: "ashby", label: "Ashby", slug_hint: "Your Ashby organisation slug" },
  {
    value: "workable",
    label: "Workable",
    slug_hint: 'Your Workable subdomain (e.g. "acme" from acme.workable.com)',
  },
  { value: "teamtailor", label: "Teamtailor", slug_hint: "Your Teamtailor company slug" },
  { value: "breezy", label: "Breezy HR", slug_hint: "Your Breezy company slug" },
  {
    value: "smartrecruiters",
    label: "SmartRecruiters",
    slug_hint: "Your SmartRecruiters company ID",
  },
  {
    value: "bamboohr",
    label: "BambooHR",
    slug_hint: 'Your BambooHR subdomain (e.g. "acme" from acme.bamboohr.com)',
  },
];

export const VALID_STATUSES: TrackerStatus[] = [
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "ghosted",
  "saved",
];
export const COUNTRY_MAP: Record<string, { name: string; flag: string }> = {
  ireland: { name: "Ireland", flag: "🇮🇪" },
  germany: { name: "Germany", flag: "🇩🇪" },
  netherlands: { name: "Netherlands", flag: "🇳🇱" },
  "united kingdom": { name: "UK", flag: "🇬🇧" },
  uk: { name: "UK", flag: "🇬🇧" },
  london: { name: "UK", flag: "🇬🇧" },
  berlin: { name: "Germany", flag: "🇩🇪" },
  amsterdam: { name: "Netherlands", flag: "🇳🇱" },
  dublin: { name: "Ireland", flag: "🇮🇪" },
  spain: { name: "Spain", flag: "🇪🇸" },
  barcelona: { name: "Spain", flag: "🇪🇸" },
  madrid: { name: "Spain", flag: "🇪🇸" },
  portugal: { name: "Portugal", flag: "🇵🇹" },
  lisbon: { name: "Portugal", flag: "🇵🇹" },
  france: { name: "France", flag: "🇫🇷" },
  paris: { name: "France", flag: "🇫🇷" },
  sweden: { name: "Sweden", flag: "🇸🇪" },
  stockholm: { name: "Sweden", flag: "🇸🇪" },
  denmark: { name: "Denmark", flag: "🇩🇰" },
  copenhagen: { name: "Denmark", flag: "🇩🇰" },
  finland: { name: "Finland", flag: "🇫🇮" },
  helsinki: { name: "Finland", flag: "🇫🇮" },
  poland: { name: "Poland", flag: "🇵🇱" },
  warsaw: { name: "Poland", flag: "🇵🇱" },
  usa: { name: "USA", flag: "🇺🇸" },
  "united states": { name: "USA", flag: "🇺🇸" },
  egypt: { name: "Egypt", flag: "🇪🇬" },
  cairo: { name: "Egypt", flag: "🇪🇬" },
  "saudi arabia": { name: "Saudi Arabia", flag: "🇸🇦" },
  "united arab emirates": { name: "UAE", flag: "🇦🇪" },
  uae: { name: "UAE", flag: "🇦🇪" },
  dubai: { name: "UAE", flag: "🇦🇪" },
  riyadh: { name: "Saudi Arabia", flag: "🇸🇦" },
  "czech republic": { name: "Czech Republic", flag: "🇨🇿" },
  czechia: { name: "Czech Republic", flag: "🇨🇿" },
  prague: { name: "Czech Republic", flag: "🇨🇿" },
  romania: { name: "Romania", flag: "🇷🇴" },
  bucharest: { name: "Romania", flag: "🇷🇴" },
  hungary: { name: "Hungary", flag: "🇭🇺" },
  budapest: { name: "Hungary", flag: "🇭🇺" },
  austria: { name: "Austria", flag: "🇦🇹" },
  vienna: { name: "Austria", flag: "🇦🇹" },
  switzerland: { name: "Switzerland", flag: "🇨🇭" },
  zurich: { name: "Switzerland", flag: "🇨🇭" },
  geneva: { name: "Switzerland", flag: "🇨🇭" },
  belgium: { name: "Belgium", flag: "🇧🇪" },
  brussels: { name: "Belgium", flag: "🇧🇪" },
  bulgaria: { name: "Bulgaria", flag: "🇧🇬" },
  sofia: { name: "Bulgaria", flag: "🇧🇬" },
  singapore: { name: "Singapore", flag: "🇸🇬" },
  japan: { name: "Japan", flag: "🇯🇵" },
  "south africa": { name: "South Africa", flag: "🇿🇦" },
  gibraltar: { name: "Gibraltar", flag: "🇬🇮" },
  mexico: { name: "Mexico", flag: "🇲🇽" },
  argentina: { name: "Argentina", flag: "🇦🇷" },
  brazil: { name: "Brazil", flag: "🇧🇷" },
  india: { name: "India", flag: "🇮🇳" },
  indonesia: { name: "Indonesia", flag: "🇮🇩" },
  norway: { name: "Norway", flag: "🇳🇴" },
  oslo: { name: "Norway", flag: "🇳🇴" },
  canada: { name: "Canada", flag: "🇨🇦" },
  toronto: { name: "Canada", flag: "🇨🇦" },
  australia: { name: "Australia", flag: "🇦🇺" },
  sydney: { name: "Australia", flag: "🇦🇺" },
  remote: { name: "Remote", flag: "🌍" },
};

/**
 * ISO 3166-1 alpha-2 code → flag emoji.
 * Used by submit/route.ts to stamp a flag on incoming company submissions.
 * Keep in sync with COUNTRY_MAP — every flag here should have a corresponding
 * name/city entry there so scraped jobs and submissions resolve consistently.
 */
export const COUNTRY_FLAGS: Record<string, string> = {
  US: "🇺🇸",
  UK: "🇬🇧",
  GB: "🇬🇧",
  DE: "🇩🇪",
  FR: "🇫🇷",
  EG: "🇪🇬",
  NL: "🇳🇱",
  ES: "🇪🇸",
  IT: "🇮🇹",
  PL: "🇵🇱",
  CA: "🇨🇦",
  AU: "🇦🇺",
  SE: "🇸🇪",
  NO: "🇳🇴",
  DK: "🇩🇰",
  FI: "🇫🇮",
  PT: "🇵🇹",
  CZ: "🇨🇿",
  RO: "🇷🇴",
  HU: "🇭🇺",
  AT: "🇦🇹",
  CH: "🇨🇭",
  BE: "🇧🇪",
  BG: "🇧🇬",
  IE: "🇮🇪",
  SG: "🇸🇬",
  JP: "🇯🇵",
  ZA: "🇿🇦",
  GI: "🇬🇮",
  MX: "🇲🇽",
  AR: "🇦🇷",
  BR: "🇧🇷",
  IN: "🇮🇳",
  ID: "🇮🇩",
  PH: "🇵🇭",
  SA: "🇸🇦",
  AE: "🇦🇪",
};

export const MODE_COLORS: Record<JobMode, string> = {
  local: "var(--green)",
  global: "var(--amber)",
};

/**
 * ISO 3166-1 alpha-2 code from a country flag emoji (a regional indicator
 * pair). Returns null for non-country flags (e.g. 🌍) and malformed input.
 * Used to derive the source-company country from the catalog country_flag.
 */
export function sourceCountryCodeFromFlag(countryFlag: string): string | null {
  const chars = Array.from(countryFlag);
  if (chars.length !== 2) return null;
  const first = chars[0].codePointAt(0) ?? 0;
  const second = chars[1].codePointAt(0) ?? 0;
  const INDICATOR_A = 0x1f1e6;
  const INDICATOR_Z = 0x1f1ff;
  if (first < INDICATOR_A || first > INDICATOR_Z || second < INDICATOR_A || second > INDICATOR_Z) {
    return null;
  }
  return String.fromCharCode(first - INDICATOR_A + 65, second - INDICATOR_A + 65);
}

/**
 * Country flag emoji for an ISO 3166-1 alpha-2 code (the regional indicator
 * pair is a deterministic function of the code). Covers every ISO code,
 * including the ones without a literal COUNTRY_FLAGS entry.
 */
export function countryFlagFromCode(countryCode: string): string | null {
  if (!/^[A-Z]{2}$/.test(countryCode)) return null;
  const INDICATOR_A = 0x1f1e6;
  return String.fromCodePoint(
    INDICATOR_A + countryCode.charCodeAt(0) - 65,
    INDICATOR_A + countryCode.charCodeAt(1) - 65,
  );
}
