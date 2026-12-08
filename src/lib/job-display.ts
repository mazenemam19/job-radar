import { normalizePostingLocation } from "./job-normalization";
import type { RawJob } from "./types";

/**
 * Vocabulary that carries no place information. ATS feeds sometimes put the
 * work arrangement ("Hybrid", "In-Office") or a placeholder ("N/A") in the
 * location field; a location made up only of these words (plus punctuation
 * and connectives) says nothing about where the job is, so it renders as
 * "Location not specified" instead of the raw string.
 */
const NON_PLACE_VOCABULARY =
  /\b(hybrid|in[-\s]?office|onsite|on[-\s]?site|office|headquarters|hq|remote|distributed|flexible|flex|anywhere|any\s+office|n\s*[\/.]\s*a|unknown|location|tbd|none|not\s+specified|or|and)\b/gi;

function hasNoPlaceContent(location: string): boolean {
  // Unicode-aware: only punctuation/spacing/digits are discarded, so
  // non-Latin place names (東京, Москва, Αθήνα) keep rendering as locations.
  return location.replace(NON_PLACE_VOCABULARY, " ").replace(/[^\p{L}]/gu, "").length === 0;
}

/**
 * Display a posting's own source location, never the ATS company's legacy
 * country label. Older rows can have a correctly-normalized country_code but
 * a stale country/country_flag inherited from the company (for example a
 * Berlin posting shown with Finland's flag). Re-normalising the source field
 * at the display boundary keeps that historical redundancy from misleading a
 * job seeker while the additive data backfill catches up.
 */
export function formatJobLocation(
  job: Pick<RawJob, "location" | "source_location" | "title">,
): string {
  const sourceLocation = job.source_location?.trim() || job.location.trim();

  if (!sourceLocation || hasNoPlaceContent(sourceLocation)) {
    return "🌍 Location not specified";
  }
  const normalized = normalizePostingLocation(sourceLocation, job.title);
  if (!normalized.countryCode) return `🌍 ${sourceLocation}`;
  return `${normalized.countryFlag} ${sourceLocation}`;
}

/** "Today" / "Yesterday" / "3d ago" / "2w ago" / "4mo ago", or "Unknown" for a bad date. */
export function formatRelativeDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Unknown";
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

/**
 * Posted-date label for a job card. When the source never gave a real post
 * date, falls back to an approximate age since fetch and says so explicitly.
 */
export function formatPostedLabel(
  job: Pick<RawJob, "date_unknown" | "fetched_at" | "posted_at">,
): string {
  if (job.date_unknown) {
    const days = Math.round((Date.now() - Date.parse(job.fetched_at)) / 86_400_000);
    return `~${days}d ago (date unknown)`;
  }
  return formatRelativeDate(job.posted_at);
}
