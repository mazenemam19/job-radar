// src/lib/gemini-model-fallback.ts
// Shared "try each model in MODEL_QUEUE, bail immediately on an invalid key,
// otherwise fall through to the next model, and report whether every failure
// was quota-related" loop. Used by both the batch-filtering pipeline
// (gemini-batch-filter.ts) and generateApplicationStrategy (gemini.ts) --
// this shape used to live duplicated in both, which pushed each over the
// complexity limit on its own.

import { GoogleGenAI } from "@google/genai";

// Models tried in order; falls back to next on quota/error.
// gemini-3.1-pro-preview was removed: this project's Gemini
// account is unbilled, and 3.1-pro sits in Google's zero-allocation
// "Free Tier" bucket (not the real "Free Usage Allowance" bucket) --
// every call returns 429 limit:0 regardless of usage, load, or pacing.
// It isn't rate-limited, it's structurally inaccessible on this billing
// tier, so keeping it in the queue only bought a guaranteed-failed round
// trip on every single batch before falling through to a model that works.
export const MODEL_QUEUE = [
  "gemini-3.5-flash",
  "gemini-3.1-flash-lite-preview",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];

// Recognizable shape of a Gemini quota/rate-limit error.
function isQuotaError(msg: string): boolean {
  return msg.includes("429") || msg.includes("quota") || msg.includes("RESOURCE_EXHAUSTED");
}

// Thrown by callWithModelFallback only when every model in MODEL_QUEUE failed
// and every one of those failures was specifically a quota/rate-limit error —
// as opposed to a network error, bad response, or other transient failure.
// Lets callers surface a distinct "quota exhausted" badge instead of a
// generic failure.
export class GeminiQuotaExhaustedError extends Error {
  constructor() {
    super("All Gemini models exhausted their quota");
    this.name = "GeminiQuotaExhaustedError";
  }
}

type ModelAttempt<T> = { value: T } | { retry: true; quota: boolean; msg: string };

type FallbackOptions = {
  // A caller-owned cancellation remains a hard stop. This is intentionally
  // distinct from the timeout we create for one model attempt below.
  abortSignal?: AbortSignal;
  // Total time available to try models in the queue. The queue stops when
  // this budget is consumed, rather than letting one slow model consume the
  // entire request.
  timeoutMs?: number;
  // Maximum time to give one model before trying the next one.
  perModelTimeoutMs?: number;
};

function shouldStopRetrying(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes("401") || msg.includes("API_KEY_INVALID") || msg.includes("INVALID_ARGUMENT");
}

function throwIfCallerAborted(parentSignal: AbortSignal | undefined): void {
  if (parentSignal?.aborted) throw new Error("Gemini request aborted");
}

function createAttemptAbortSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number | undefined,
) {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromParent = () => controller.abort(parentSignal?.reason);

  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener("abort", abortFromParent, { once: true });

  const timeout =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          controller.abort(new Error("Gemini model attempt timed out"));
        }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeOut: () => timedOut,
    dispose: () => {
      if (timeout !== undefined) clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abortFromParent);
    },
  };
}

function retryResultForError<T>(
  err: unknown,
  parentSignal: AbortSignal | undefined,
  attempt: ReturnType<typeof createAttemptAbortSignal>,
  timeoutMs: number | undefined,
): ModelAttempt<T> {
  throwIfCallerAborted(parentSignal);
  if (shouldStopRetrying(err)) throw err;
  if (attempt.didTimeOut()) {
    return { retry: true, quota: false, msg: `timed out after ${timeoutMs}ms` };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return { retry: true, quota: isQuotaError(msg), msg };
}

function remainingTimeoutMs(deadline: number | undefined): number | undefined {
  return deadline === undefined ? undefined : deadline - Date.now();
}

function hasTimedOut(remainingMs: number | undefined): boolean {
  return remainingMs !== undefined && remainingMs <= 0;
}

function attemptTimeoutMs(
  options: FallbackOptions | undefined,
  remainingMs: number | undefined,
): number | undefined {
  const perModelTimeoutMs = options?.perModelTimeoutMs;
  if (perModelTimeoutMs === undefined || remainingMs === undefined) return perModelTimeoutMs;
  return Math.min(perModelTimeoutMs, remainingMs);
}

async function tryModelCall<T>(
  genAI: GoogleGenAI,
  model: string,
  temperature: number,
  prompt: string,
  parse: (text: string) => T | null,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): Promise<ModelAttempt<T>> {
  const attempt = createAttemptAbortSignal(parentSignal, timeoutMs);
  try {
    throwIfCallerAborted(parentSignal);
    const response = await genAI.models.generateContent({
      model,
      contents: prompt,
      config: { temperature, abortSignal: attempt.signal },
    });
    const parsed = parse(response.text ?? "");
    if (parsed !== null) return { value: parsed };
    return { retry: true, quota: false, msg: "empty or invalid response" };
  } catch (err) {
    return retryResultForError(err, parentSignal, attempt, timeoutMs);
  } finally {
    attempt.dispose();
  }
}

/**
 * Tries each model in MODEL_QUEUE in order against `prompt`, using `parse` to
 * validate/extract a result from the raw text. Returns the first successful
 * `{ value, model }` pair. Throws GeminiQuotaExhaustedError if every model
 * failed and every failure was quota-related, otherwise a generic Error with
 * `exhaustedMessage`. A per-model timeout advances to the next model; only a
 * caller-owned abort stops the queue immediately.
 */
export async function callWithModelFallback<T>(
  apiKey: string,
  temperature: number,
  prompt: string,
  parse: (text: string) => T | null,
  label: string,
  exhaustedMessage: string,
  options?: FallbackOptions,
): Promise<{ value: T; model: string }> {
  const genAI = new GoogleGenAI({ apiKey });
  let allFailuresWereQuota = true;
  const deadline = options?.timeoutMs === undefined ? undefined : Date.now() + options.timeoutMs;

  for (const model of MODEL_QUEUE) {
    throwIfCallerAborted(options?.abortSignal);
    const remainingMs = remainingTimeoutMs(deadline);
    if (hasTimedOut(remainingMs)) break;

    const result = await tryModelCall(
      genAI,
      model,
      temperature,
      prompt,
      parse,
      options?.abortSignal,
      attemptTimeoutMs(options, remainingMs),
    );
    if ("value" in result) return { value: result.value, model };

    if (!result.quota) allFailuresWereQuota = false;
    console.warn(`[gemini] ${label} — model ${model} failed, trying next... Error:`, result.msg);
  }

  throw allFailuresWereQuota ? new GeminiQuotaExhaustedError() : new Error(exhaustedMessage);
}
