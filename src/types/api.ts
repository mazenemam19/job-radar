import { Job, JobMode } from "./job";

export interface BaseCompany {
  name: string;
  country: string;
  countryFlag: string;
  city?: string;
}

export interface ATSConfig extends BaseCompany {
  ats:
    | "greenhouse"
    | "lever"
    | "ashby"
    | "workable"
    | "teamtailor"
    | "breezy"
    | "smartrecruiters"
    | "bamboohr"
    | "remotive"
    | "remoteok"
    | "himalayas"
    | "arbeitnow"
    | "weworkremotely"
    | "workingnomads"
    | "fau";
  slug: string;
}

export interface ATSRawInput {
  id: string;
  title: string;
  location: string;
  url: string;
  postedAt: string;
  description: string;
  company?: string;
  locationRestrictions?: string[];
  employmentType?: string;
  workplaceType?: string;
}

export interface FetcherResult {
  jobs: Job[];
  rawCount?: number;
  error?: string;
  /** Non-blocking issues that didn't fail the fetch (e.g. a handful of dead
   * per-job detail links on an otherwise-successful board). Distinct from
   * `error`: an `error` means the fetch failed, `warnings` means it
   * succeeded with a caveat worth surfacing. */
  warnings?: string[];
  durationMs?: number;
  ok?: boolean;
  success?: number;
  total?: number;
}

export interface GreenhouseJob {
  id: number;
  title: string;
  location: { name: string } | null;
  offices: Array<{ name: string; location: string | null }>;
  absolute_url: string;
  updated_at: string;
  content: string;
  employment_type?: string | null;
}

/** One listing from the Remotive public job-board feed (remotive.com/api/remote-jobs). */
export interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  company_logo?: string;
  category: string;
  tags?: string[];
  /** full_time/contract/part_time/freelance/internship — optional, often absent. */
  job_type?: string;
  publication_date: string;
  /** Geographic restriction for the remote candidate, e.g. "Worldwide" or "USA". */
  candidate_required_location?: string;
  salary?: string;
  description: string;
}

/** One listing from the RemoteOK public feed (remoteok.com/api). */
export interface RemoteOkJob {
  id: string;
  slug?: string;
  epoch?: number;
  date: string;
  company: string;
  company_logo?: string;
  position: string;
  tags?: string[];
  description: string;
  location?: string;
  apply_url?: string;
  salary_min?: number;
  salary_max?: number;
  url?: string;
}

/** The RemoteOK feed's first array element is the source's legal notice, not a listing. */
export interface RemoteOkFeedNotice {
  last_updated: number;
  legal: string;
}

/** One listing from the Himalayas public jobs feed (himalayas.app/jobs/api). */
export interface HimalayasJob {
  title: string;
  excerpt?: string;
  companyName: string;
  companySlug?: string;
  companyLogo?: string;
  /** Full Time / Part Time / Contractor / Temporary / Intern / Volunteer / Other. */
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  salaryPeriod?: string;
  currency?: string | null;
  seniority?: string[];
  /** Country names where applicants must be based; empty means worldwide. */
  locationRestrictions?: string[];
  timezoneRestrictions?: number[];
  categories?: string[];
  parentCategories?: string[];
  description: string;
  /** Unix seconds when the job was last updated. */
  pubDate?: number;
  /** Unix seconds: the latest the job stays listed. */
  expiryDate?: number;
  /** Himalayas job page URL — used for Apply actions unchanged (incl. utm_source=api). */
  applicationLink?: string;
  /** Stable unique job identifier; dedupe on this. */
  guid: string;
}

export interface HimalayasFeedResponse {
  comments?: string;
  updatedAt?: number;
  offset?: number;
  limit?: number;
  totalCount?: number;
  nextCursor?: string;
  jobs: HimalayasJob[];
}

/** One listing from the Arbeitnow public job-board feed (arbeitnow.com/api/job-board-api). */
/** One listing from the Working Nomads public exposed-jobs feed. */
export interface WorkingNomadsJob {
  url: string;
  title: string;
  description?: string;
  company_name?: string;
  category_name?: string;
  tags?: string;
  location?: string;
  pub_date?: string;
}

export interface ArbeitnowJob {
  slug?: string;
  company_name?: string;
  title: string;
  description?: string;
  remote?: boolean;
  url: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  /** Unix seconds when the job was created/published. */
  created_at?: number;
}

export interface LeverJob {
  id: string;
  text: string;
  categories: { location: string; commitment?: string } | null;
  hostedUrl: string;
  createdAt: number;
  description: string;
  descriptionBody?: string | null;
  opening?: string | null;
  additional?: string | null;
  lists?: Array<{ text?: string | null; content?: string | null }>;
}

export interface AshbyJob {
  id: string;
  title: string;
  /**
   * Ashby's current public posting API exposes the primary location as
   * `location`. `locationName` is retained as an optional compatibility
   * fallback for older responses.
   */
  location?: string | null;
  locationName?: string | null;
  jobUrl: string;
  publishedAt: string;
  descriptionHtml: string;
  employmentType?: string | null;
  workplaceType?: string | null;
}

export interface WorkableJob {
  shortcode: string;
  title: string;
  city: string;
  url: string;
  published_on: string;
  description: string;
  employment_type?: string | null;
  workplace?: string | null;
}

export interface WorkableDetail {
  full_description?: string;
  description?: string;
}

export interface TeamtailorJob {
  id: string;
  attributes: {
    title: string;
    "location-name": string | null;
    "external-url": string | null;
    "published-at": string;
    "body-html": string;
    "employment-type"?: string | null;
    "workplace-type"?: string | null;
  };
}

/**
 * Teamtailor's public jobs.json now serves JSON Feed (jsonfeed.org) format
 * for at least some companies (confirmed: Full Fabric), replacing the
 * `{ data: TeamtailorJob[] }` JSON:API-style shape above. `_jobposting` is
 * a non-standard JSON Feed extension carrying a schema.org JobPosting-style
 * location.
 */
export interface TeamtailorFeedItem {
  id: string;
  url: string;
  title?: string;
  content_html?: string;
  date_published?: string;
  _jobposting?: {
    employmentType?: string | null;
    jobLocation?:
      | string
      | {
          address?: {
            addressLocality?: string | null;
            addressCountry?: string | null;
          };
        };
  };
}

export interface BreezyJob {
  id: string;
  name: string;
  location?: { name: string };
  url: string;
  updated_at: string;
  description: string;
  type?: string | null;
  employment_type?: string | null;
  workplace_type?: string | null;
}

export interface SRJob {
  id: string;
  name: string;
  ref: string;
  location: { fullLocation: string };
  releasedDate: string;
  typeOfEmployment?: string | null;
  employmentType?: string | null;
  workplaceType?: string | null;
}

export type SRJobAdSection = { title: string; text: string };

export interface SRJobAdSections {
  jobDescription?: SRJobAdSection;
  qualifications?: SRJobAdSection;
  additionalInformation?: SRJobAdSection;
  companyDescription?: SRJobAdSection;
  videos?: { title: string; urls: string[] };
}

export interface SRDetail {
  jobAd?: { sections?: SRJobAdSections };
}

export interface BambooJob {
  id: string;
  jobOpeningName: string;
  city: string;
  country: string;
  datePosted: string;
  employmentType?: string | null;
  employmentStatus?: string | null;
}

/** Shape of GET https://{slug}.bamboohr.com/careers/{id}/detail.
 * Only the field this codebase actually reads. */
export interface BambooDetail {
  result?: {
    jobOpening?: {
      description?: string;
    };
  };
}

export interface GeminiFilterResult {
  passed: boolean;
  reason: string;
  quote?: string;
  id: string;
  redFlags?: string[];
}

export type DomainCounts = Record<string, number>;

export interface WorkableCooldownEntry {
  slug: string;
  until: string;
}

export type WorkableBudgetConfig = { global: number; local: number };

export interface DispatchCursor {
  companyId: string;
  createdAt: string;
  /** A company can have two enabled pipelines. Keeping the mode makes the
   * persisted cursor resume after the exact task that completed. */
  mode?: JobMode;
}

export type CronRunTrigger = "github_actions" | "vercel_cron" | "manual";

/** Second argument for route handlers on a single `[id]` dynamic segment. */
export type IdRouteContext = { params: Promise<{ id: string }> };

export interface CronRunSourceHealthEntry {
  fetched: number;
  errors: number;
  company: string;
}

/** Success payload of GET/POST /api/cron. */
export interface CronRunResponseData {
  total_fetched: number;
  duration_ms: number;
  error_count: number;
  errors: string[];
  warning_count: number;
  warnings: string[];
  source_health: Record<string, CronRunSourceHealthEntry>;
  email_sent_count: number;
  email_failed_count: number;
  trigger: CronRunTrigger;
}

export type CronRunResponse =
  | { ok: true; data: CronRunResponseData }
  | { ok: false; code?: string; error: string };
