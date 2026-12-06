import type { RawJob } from "./types";
import { callWithModelFallback, GeminiQuotaExhaustedError } from "./gemini-model-fallback";

export const BATCH_SIZE = 10;
export const MAX_DESCRIPTION_CHARS = 2_000;
export const MODEL_ATTEMPT_TIMEOUT_MS = 8_000;

/** Inter-batch pacing for Gemini quota headroom (RPM/TPM bursts); not a
 * correctness delay — callers clamp it to the time budget they have left. */
export const BATCH_DELAY_MS = 300;

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const RESPONSE_FORMAT_INSTRUCTIONS = `Respond with ONLY a JSON array, no markdown, no preamble. Each element must be:
{ "idx": <number>, "pass": true/false, "reason": "<one short sentence>" }
"idx" must exactly match the "idx" field given for that job below. Include a decision for every job listed — do not skip any.`;

interface GeminiDecision {
  idx: number;
  pass: boolean;
  reason: string;
}

export interface FilterResult {
  id: string;
  pass: boolean;
  reason: string | null;
  reviewed: boolean;
  quotaExhausted?: boolean;
}

async function callGemini(apiKey: string, prompt: string, timeoutMs: number): Promise<string> {
  const { value } = await callWithModelFallback(
    apiKey,
    0,
    prompt,
    (text) => (text.trim() ? text : null),
    "callGemini",
    "All Gemini models exhausted",
    { timeoutMs, perModelTimeoutMs: MODEL_ATTEMPT_TIMEOUT_MS },
  );
  return value;
}

async function callGeminiWithinBudget(
  apiKey: string,
  prompt: string,
  timeoutMs: number,
): Promise<string> {
  return callGemini(apiKey, prompt, timeoutMs);
}

function parseDecisions(text: string): GeminiDecision[] {
  const clean = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  try {
    const parsed = JSON.parse(clean);
    if (Array.isArray(parsed)) return parsed as GeminiDecision[];
    return [];
  } catch {
    return [];
  }
}

function buildResultMap(
  jobs: RawJob[],
  decisions: GeminiDecision[],
  raw: string,
): Map<string, FilterResult> {
  const resultMap = new Map<string, FilterResult>();
  const seenIdx = new Set<number>();

  for (const d of decisions) {
    const idx = d.idx;
    const isValidIdx =
      typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < jobs.length;

    if (!isValidIdx) {
      console.error(
        `[gemini] Decision with invalid/out-of-range idx (${JSON.stringify(idx)}) for a batch of ${jobs.length}. Raw response:`,
        raw,
      );
      continue;
    }
    if (seenIdx.has(idx)) {
      console.error(
        `[gemini] Duplicate idx ${idx} in response, ignoring repeat. Raw response:`,
        raw,
      );
      continue;
    }
    seenIdx.add(idx);

    const job = jobs[idx];
    resultMap.set(job.id, {
      id: job.id,
      pass: Boolean(d.pass),
      reason: d.reason ?? null,
      reviewed: true,
    });
  }

  const missing = jobs.filter((j) => !resultMap.has(j.id));
  if (missing.length > 0) {
    console.error(
      `[gemini] ${missing.length}/${jobs.length} jobs had no matching decision in Gemini's response (failing open). Raw response:`,
      raw,
    );
  }

  return resultMap;
}

function failOpenResultMap(jobs: RawJob[], err: unknown): Map<string, FilterResult> {
  console.error("[gemini] Batch filter failed:", err);
  const quotaExhausted = err instanceof GeminiQuotaExhaustedError;
  const resultMap = new Map<string, FilterResult>();
  for (const j of jobs) {
    resultMap.set(j.id, {
      id: j.id,
      pass: true,
      reason: quotaExhausted ? "gemini-quota-exhausted" : "gemini-unavailable",
      reviewed: false,
      quotaExhausted,
    });
  }
  return resultMap;
}

/**
 * Filters a batch of raw jobs using Gemini with the user's custom prompt.
 * Called once per batch (BATCH_SIZE jobs).
 *
 * Returns a map of job.id → { pass, reason }.
 */
export async function filterBatch(
  apiKey: string,
  jobs: RawJob[],
  promptTemplate: string,
  timeBudgetMs = MODEL_ATTEMPT_TIMEOUT_MS,
): Promise<Map<string, FilterResult>> {
  const jobSummaries = jobs.map((j, idx) => ({
    idx,
    title: j.title,
    company: j.company,
    location: j.location,
    description: j.description.slice(0, MAX_DESCRIPTION_CHARS),
  }));

  const prompt = `${promptTemplate}

${RESPONSE_FORMAT_INSTRUCTIONS}

Jobs to evaluate:
${JSON.stringify(jobSummaries, null, 2)}`;

  let resultMap: Map<string, FilterResult>;
  try {
    const raw = await callGeminiWithinBudget(apiKey, prompt, timeBudgetMs);
    resultMap = buildResultMap(jobs, parseDecisions(raw), raw);
  } catch (err) {
    resultMap = failOpenResultMap(jobs, err);
  }

  for (const j of jobs) {
    if (!resultMap.has(j.id)) {
      resultMap.set(j.id, { id: j.id, pass: true, reason: null, reviewed: false });
    }
  }

  return resultMap;
}
