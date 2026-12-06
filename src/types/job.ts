export type JobMode = "local" | "global";

export type JobEmploymentType =
  | "full_time"
  | "part_time"
  | "working_student"
  | "internship"
  | "contract"
  | "temporary"
  | "mini_job"
  | "apprenticeship"
  | "freelance"
  | "other";

export type WorkAuthorizationStatus =
  | "sponsorship_available"
  | "sponsorship_unavailable"
  | "authorization_required"
  | "unclear";

export type JobSource = "company" | "local";

export interface Job {
  id: string;
  source: JobSource;
  mode: JobMode;
  sourceName?: string;
  title: string;
  company: string;
  location: string;
  country: string;
  countryFlag: string;
  url: string;
  description: string;
  isRemote?: boolean;
  salary?: string;
  postedAt: string;
  dateUnknown?: boolean;
  visaSponsorship: boolean;
  matchedSkills: string[];
  bonusSkills: string[];
  missingSkills: string[];
  skillMatchScore: number;
  recencyScore: number;
  relocationBonus: number;
  totalScore: number;
  redFlags?: string[];
  fetchedAt: string;
  geminiPassed?: boolean;
  geminiReason?: string;
  workAuthorizationStatus?: WorkAuthorizationStatus;
  workAuthorizationEvidence?: string | null;
  sourceLocation?: string;
  city?: string | null;
  countryCode?: string | null;
  workplaceType?: "on_site" | "hybrid" | "remote" | "unknown";
  employmentTypes?: JobEmploymentType[];
  languageRequirements?: string[];
  languageEvidence?: string | null;
}
