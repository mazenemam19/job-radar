import { createHash } from "node:crypto";

/**
 * Derives the stable raw_jobs.id for a posting from its ATS, provider source
 * id, and URL. Legacy pipeline prefixes are stripped from provider ids; non-URL
 * identities are lowercased, URL identities are normalized (hostname
 * lowercased, fragment and trailing slashes stripped), and a missing provider
 * id falls back to the normalized URL.
 */
export function canonicalPostingId(ats: string, sourceId: string, url: string): string {
  let identity = sourceId.trim().replace(/^(?:local|global|visa)_/, "") || url.trim();
  try {
    const parsed = new URL(identity);
    parsed.hash = "";
    parsed.hostname = parsed.hostname.toLowerCase();
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    identity = parsed.toString();
  } catch {
    identity = identity.toLowerCase();
  }
  const digest = createHash("sha256").update(`${ats}:${identity}`).digest("hex").slice(0, 40);
  return `${ats}_${digest}`;
}
