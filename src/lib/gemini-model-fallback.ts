import { GoogleGenAI } from "@google/genai";

export const MODEL_QUEUE = [
  "gemini-3.5-flash",
  "gemini-3.1-flash-lite-preview",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];

function isQuotaError(msg: string): boolean {
  return msg.includes("429") || msg.includes("quota") || msg.includes("RESOURCE_EXHAUSTED");
}

export class GeminiQuotaExhaustedError extends Error {
  constructor() {
    super("All Gemini models exhausted their quota");
    this.name = "GeminiQuotaExhaustedError";
  }
}

type ModelAttempt<T> = { value: T } | { retry: true; quota: boolean; msg: string };

type FallbackOptions = {
  abortSignal?: AbortSignal;
  timeoutMs?: number;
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
