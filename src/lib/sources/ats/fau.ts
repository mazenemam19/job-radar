import { createHash } from "node:crypto";
import type { ATSConfig, ATSRawInput, FetcherResult } from "@/types";
import type { JobMode } from "@/lib/types";
import { safeFetch } from "./http";
import { processJobs } from "./job-processing";

const FAU_FEED_URL = "https://www.jobs.fau.de/jobs/feed/";
const FAU_COMPANY = "FAU";
/** The live feed is ~26 KB with ~32 items; reject larger bodies before parsing. */
const FAU_MAX_FEED_CHARS = 2_000_000;
const SAFE_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * FAU Jobs is Friedrich-Alexander-Universität Erlangen-Nürnberg's job board:
 * one catalog row (source_name "FAU Jobs") dispatches the public feed and each
 * listing's company is "FAU".
 *
 * Decision (recorded on issue #166, 2026-12-30): feed-only ingest. The site's
 * HTML detail pages and wp-json API sit behind an anti-bot layer (Anubis PoW;
 * REST API disabled with 403), so the connector reads the RSS feed only and
 * deliberately does not fetch detail pages or attempt to bypass that challenge.
 *
 * Source basis: https://www.jobs.fau.de/jobs/feed/ — public WordPress RSS 2.0,
 * 200 OK, ~26 KB, 32 items, no key or auth, no bot challenge (verified
 * 2026-12-29 and re-verified 2026-12-30). `?paged=2` returns 404, so there is
 * a single feed page. Items carry `title`, `link`, `guid` (same URL),
 * `pubDate`, and empty descriptions; `content:encoded` is only a link back to
 * the posting. Every feed item is ingested each run (the feed includes older
 * postings back to 2025-12-02 and exposes no expiry), bounded by one RSS pull
 * per cron run; no numeric rate limit is documented. Attribution is the
 * stored posting `link` plus the catalog's `source_name` ("FAU Jobs").
 *
 * Feed-only caveats: fields are title, link, pubDate, and guid only; there is
 * no description, location, employment type, or salary. Location is unknown
 * (empty input; the normalizer renders "Unknown location") and is never
 * assumed to be Erlangen/Nürnberg/Bamberg/Fürth, so matching is title-only.
 * Older feed items are included; the feed currently holds ~32 items. Duplicate
 * guid/link values collapse to one entry, malformed entries (missing title,
 * or missing both guid and link) are skipped, and a response without `<rss>`/
 * `<channel>` or any `<item>` is reported as a wrong feed shape.
 *
 * The feed is flat RSS 2.0, so items and tags are scanned with linear,
 * non-backtracking patterns plus CDATA/entity decoding (rejecting NUL and
 * surrogate numeric references) rather than adding an XML dependency, and
 * response bodies over 2,000,000 characters are rejected before parsing. The listing URL is a
 * full URL, so the id uses its last path segment when it is a safe token,
 * falling back to a short content hash to keep provider ids compact.
 */
export async function fetchFau(
  c: ATSConfig,
  mode: JobMode,
  signal?: AbortSignal,
): Promise<FetcherResult> {
  const t0 = Date.now();
  const res = await safeFetch(FAU_FEED_URL, undefined, undefined, signal);
  if (!res) return failedFetch("Network/Timeout", t0);
  if (!res.ok) return failedFetch(`HTTP ${res.status}`, t0);

  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    return failedFetch(
      `Failed to read FAU jobs feed: ${e instanceof Error ? e.message : String(e)}`,
      t0,
    );
  }

  if (text.length > FAU_MAX_FEED_CHARS) {
    return failedFetch("Unexpected FAU jobs feed shape (response too large)", t0);
  }
  const parsed = parseFeed(text);
  if (!parsed) {
    return failedFetch("Unexpected FAU jobs feed shape (expected RSS with items)", t0);
  }

  const items = dedupeByIdentity(parsed);
  const processed = processJobs(
    items.map((item) => toRawInput(item, mode)),
    c,
    mode,
  );
  return { jobs: processed, rawCount: items.length, durationMs: Date.now() - t0, ok: true };
}

function failedFetch(error: string, t0: number): FetcherResult {
  return { jobs: [], rawCount: 0, error, durationMs: Date.now() - t0, ok: false };
}

interface ParsedItem {
  title: string;
  link: string;
  guid: string;
  pubDate: string;
}

const ITEM_OPEN = /<item(?:\s[^>]*)?>/gi;
const ITEM_CLOSE = /<\/item>/gi;

const FIELD_PATTERNS = {
  title: /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i,
  link: /<link(?:\s[^>]*)?>([\s\S]*?)<\/link>/i,
  guid: /<guid(?:\s[^>]*)?>([\s\S]*?)<\/guid>/i,
  pubDate: /<pubDate(?:\s[^>]*)?>([\s\S]*?)<\/pubDate>/i,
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
  return { title, link, guid, pubDate: extractField(block, "pubDate") };
}

function extractField(block: string, tag: FeedTag): string {
  const match = FIELD_PATTERNS[tag].exec(block);
  if (!match) return "";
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

function isValidXmlCodePoint(codePoint: number): boolean {
  if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return false;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return false;
  return codePoint >= 0x20 || codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d;
}

function decodeNumericEntity(body: string, fallback: string): string {
  const isHex = body[1] === "x" || body[1] === "X";
  const codePoint = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
  if (!isValidXmlCodePoint(codePoint)) return fallback;
  return String.fromCodePoint(codePoint);
}

function dedupeByIdentity(items: ParsedItem[]): ParsedItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = (item.guid || item.link).trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toRawInput(item: ParsedItem, mode: JobMode): ATSRawInput {
  const identity = item.guid || item.link;
  return {
    id: `${mode}_fau_${sourceKey(identity)}`,
    title: item.title,
    company: FAU_COMPANY,
    location: "",
    url: (item.link || item.guid).trim(),
    postedAt: toIsoDate(item.pubDate),
    description: "",
  };
}

function toIsoDate(value: string): string {
  if (!value) return "";
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? "" : new Date(ms).toISOString();
}

function sourceKey(identity: string): string {
  const normalized = identity.trim();
  return (
    slugFromUrl(normalized) ??
    createHash("sha256").update(normalized.toLowerCase()).digest("hex").slice(0, 16)
  );
}

function slugFromUrl(identity: string): string | null {
  let url: URL;
  try {
    url = new URL(identity);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "jobs.fau.de") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const jobsIndex = parts.indexOf("jobs");
  if (jobsIndex < 0) return null;
  const slug = parts[jobsIndex + 1] ?? "";
  return SAFE_SLUG_PATTERN.test(slug) ? slug : null;
}
