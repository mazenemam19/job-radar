import { createHash } from "node:crypto";
import type { ATSConfig, ATSRawInput, FetcherResult } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetch } from "./http";
import { processJobs, stripHtml } from "./job-processing";

const WEWORKREMOTELY_FEED_URL = "https://weworkremotely.com/remote-jobs.rss";
const FALLBACK_COMPANY = "We Work Remotely";
/** The live all-jobs feed is ~900 KB; reject larger bodies before parsing. */
const WEWORKREMOTELY_MAX_FEED_CHARS = 2_000_000;

/**
 * We Work Remotely is a job board rather than a per-company ATS: one catalog
 * row dispatches the public RSS feed, each item's own company (the `title`
 * prefix before ": ") becomes the job's `company`, and `source_name` stays
 * "We Work Remotely". The stored `url` uses the item's `link` (falling back
 * to `guid`), linking back to the board listing — the attribution the public
 * feed requires.
 *
 * Source basis: https://weworkremotely.com/remote-jobs.rss — public RSS 2.0,
 * no key required, all categories, ~100 items with <ttl>60</ttl> (verified
 * 2026-12-29). No numeric rate limit is documented; the cron's single
 * bounded feed pull per run sits well inside the feed's 60-second TTL.
 * Listings past `expires_at` are dropped; duplicate `guid` values collapse
 * to one entry. Logos (`media:content` and description <img> tags) are not
 * ingested.
 *
 * The feed is flat RSS 2.0, so items and tags are scanned with linear,
 * non-backtracking patterns plus entity/CDATA decoding rather than adding an
 * XML dependency, and response bodies over 2 MB are rejected before parsing.
 * Descriptions arrive XML-escaped HTML; entities are decoded before
 * `stripHtml` removes the markup.
 */
export async function fetchWeWorkRemotely(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const res = await safeFetch(WEWORKREMOTELY_FEED_URL, undefined, undefined, signal);
  if (!res) return failedFetch("Network/Timeout", t0);
  if (!res.ok) return failedFetch(`HTTP ${res.status}`, t0);

  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    return failedFetch(
      `Failed to read WeWorkRemotely feed: ${e instanceof Error ? e.message : String(e)}`,
      t0,
    );
  }

  if (text.length > WEWORKREMOTELY_MAX_FEED_CHARS) {
    return failedFetch("Unexpected WeWorkRemotely feed shape (response too large)", t0);
  }
  const parsed = parseFeed(text);
  if (!parsed) {
    return failedFetch("Unexpected WeWorkRemotely feed shape (expected RSS with items)", t0);
  }

  const live = dedupeByIdentity(selectLive(parsed));
  const processed = processJobs(
    live.map((item) => toRawInput(item, mode)),
    c,
    mode,
  );
  return { jobs: processed, rawCount: live.length, durationMs: Date.now() - t0, ok: true };
}

function failedFetch(error: string, t0: number): FetcherResult {
  return { jobs: [], rawCount: 0, error, durationMs: Date.now() - t0, ok: false };
}

interface ParsedItem {
  title: string;
  region: string;
  country: string;
  state: string;
  skills: string;
  category: string;
  type: string;
  description: string;
  pubDate: string;
  expiresAt: string;
  guid: string;
  link: string;
}

const ITEM_OPEN = /<item(?:\s[^>]*)?>/gi;
const ITEM_CLOSE = /<\/item>/gi;

const FIELD_PATTERNS = {
  title: /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i,
  region: /<region(?:\s[^>]*)?>([\s\S]*?)<\/region>/i,
  country: /<country(?:\s[^>]*)?>([\s\S]*?)<\/country>/i,
  state: /<state(?:\s[^>]*)?>([\s\S]*?)<\/state>/i,
  skills: /<skills(?:\s[^>]*)?>([\s\S]*?)<\/skills>/i,
  category: /<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/i,
  type: /<type(?:\s[^>]*)?>([\s\S]*?)<\/type>/i,
  description: /<description(?:\s[^>]*)?>([\s\S]*?)<\/description>/i,
  pubDate: /<pubDate(?:\s[^>]*)?>([\s\S]*?)<\/pubDate>/i,
  expires_at: /<expires_at(?:\s[^>]*)?>([\s\S]*?)<\/expires_at>/i,
  guid: /<guid(?:\s[^>]*)?>([\s\S]*?)<\/guid>/i,
  link: /<link(?:\s[^>]*)?>([\s\S]*?)<\/link>/i,
};

type FeedTag = keyof typeof FIELD_PATTERNS;

const NAMED_ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

const ENTITY_PATTERN = /&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{1,10});/g;
const CDATA_PATTERN = /<!\[CDATA\[([\s\S]*?)\]\]>/g;

function parseFeed(text: string): ParsedItem[] | null {
  if (!/<rss\b/i.test(text) || !/<channel\b/i.test(text)) return null;
  const blocks = extractItemBlocks(text);
  if (!blocks.length) return null;

  const items: ParsedItem[] = [];
  for (const block of blocks) {
    const item = parseItem(block);
    if (item) items.push(item);
  }
  return items;
}

function extractItemBlocks(text: string): string[] {
  const blocks: string[] = [];
  ITEM_OPEN.lastIndex = 0;
  ITEM_CLOSE.lastIndex = 0;
  while (ITEM_OPEN.exec(text)) {
    ITEM_CLOSE.lastIndex = ITEM_OPEN.lastIndex;
    const close = ITEM_CLOSE.exec(text);
    if (!close) break;
    blocks.push(text.slice(ITEM_OPEN.lastIndex, close.index));
    ITEM_OPEN.lastIndex = ITEM_CLOSE.lastIndex;
  }
  return blocks;
}

function parseItem(block: string): ParsedItem | null {
  const title = extractField(block, "title");
  const guid = extractField(block, "guid");
  const link = extractField(block, "link");
  if (!title || (!guid && !link)) return null;

  return {
    title,
    region: extractField(block, "region"),
    country: extractField(block, "country"),
    state: extractField(block, "state"),
    skills: extractField(block, "skills"),
    category: extractField(block, "category"),
    type: extractField(block, "type"),
    description: extractField(block, "description"),
    pubDate: extractField(block, "pubDate"),
    expiresAt: extractField(block, "expires_at"),
    guid,
    link,
  };
}

function extractField(block: string, tag: FeedTag): string {
  const match = FIELD_PATTERNS[tag].exec(block);
  if (!match) return "";
  // Entities are decoded after unwrapping CDATA so HTML-escaped text inside
  // CDATA still renders as plain text once stripHtml removes the markup.
  return decodeEntities(unwrapCdata(match[1])).trim();
}

function unwrapCdata(value: string): string {
  return value.replace(CDATA_PATTERN, "$1");
}

function decodeEntities(value: string): string {
  return value.replace(ENTITY_PATTERN, (match, body: string) => {
    if (body.startsWith("#")) return decodeNumericEntity(body, match);
    return NAMED_ENTITIES.get(body) ?? match;
  });
}

function decodeNumericEntity(body: string, fallback: string): string {
  const isHex = body[1] === "x" || body[1] === "X";
  const codePoint = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
  if (
    !Number.isFinite(codePoint) ||
    codePoint <= 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return fallback;
  }
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return fallback;
  }
}

function dedupeByIdentity(items: ParsedItem[]): ParsedItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = (item.guid || item.link).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function selectLive(items: ParsedItem[]): ParsedItem[] {
  const now = Date.now();
  return items.filter((item) => {
    if (!item.expiresAt) return true;
    const expiresMs = Date.parse(item.expiresAt);
    return Number.isNaN(expiresMs) || expiresMs >= now;
  });
}

function toRawInput(item: ParsedItem, mode: JobMode): ATSRawInput {
  const { company, role } = splitTitle(item.title);
  const identity = item.guid || item.link;
  return {
    id: `${mode}_weworkremotely_${sourceKey(identity)}`,
    title: role,
    company,
    location: locationLabel(item),
    url: item.link || item.guid,
    postedAt: toIsoDate(item.pubDate),
    description: buildDescription(item.description, item.category, item.skills),
    employmentType: item.type || undefined,
    workplaceType: "remote",
  };
}

function splitTitle(title: string): { company: string; role: string } {
  const separator = title.indexOf(": ");
  if (separator <= 0) return { company: FALLBACK_COMPANY, role: title };
  const company = title.slice(0, separator).trim();
  const role = title.slice(separator + 2).trim();
  return {
    company: company || FALLBACK_COMPANY,
    role: role || title,
  };
}

function locationLabel(item: ParsedItem): string {
  if (item.region.trim().toLowerCase() === "anywhere in the world") return "Worldwide";
  const parts: string[] = [];
  for (const value of [item.region.trim(), item.country.trim()]) {
    if (!value) continue;
    if (parts.some((existing) => existing.toLowerCase() === value.toLowerCase())) continue;
    parts.push(value);
  }
  return parts.join(", ") || "Worldwide";
}

function toIsoDate(value: string): string {
  if (!value) return "";
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? "" : new Date(ms).toISOString();
}

function buildDescription(description: string, category: string, skills: string): string {
  const body = stripHtml(description);
  const extras: string[] = [];
  if (category) extras.push(`Category: ${category}`);
  if (skills) extras.push(`Skills: ${skills}`);
  if (!extras.length) return body;
  const extraBlock = extras.join("\n");
  return body ? `${body}\n\n${extraBlock}` : extraBlock;
}

/** Keeps generated ids under ~102 chars even for slug-derived keys. */
const SAFE_SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

function sourceKey(identity: string): string {
  return (
    slugFromGuidUrl(identity) ?? createHash("sha256").update(identity).digest("hex").slice(0, 16)
  );
}

function slugFromGuidUrl(identity: string): string | null {
  let url: URL;
  try {
    url = new URL(identity);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== "weworkremotely.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const marker = parts.indexOf("remote-jobs");
  if (marker < 0) return null;
  const slug = parts[marker + 1] ?? "";
  return SAFE_SLUG_PATTERN.test(slug) ? slug : null;
}
