import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HOST_LANE_COUNT } from "../sources/ats/http";

describe("safeFetch rate-limit handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("retries on 429 and returns the eventual successful response", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({ status: 429, ok: false, headers: new Headers() });
        }
        return Promise.resolve({
          status: 200,
          ok: true,
          headers: new Headers(),
          json: async () => ({}),
        });
      }),
    );

    const { safeFetch } = await import("../sources/ats-utils");
    const pending = safeFetch("https://boards-api.greenhouse.io/v1/boards/acme/jobs");
    await vi.runAllTimersAsync();
    const res = await pending;

    expect(calls).toBe(2);
    expect(res?.status).toBe(200);
  });

  it("gives up after MAX_429_RETRIES instead of retrying forever", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ status: 429, ok: false, headers: new Headers() }),
    );

    const { safeFetch } = await import("../sources/ats-utils");
    const pending = safeFetch("https://boards-api.greenhouse.io/v1/boards/always-429/jobs");
    await vi.runAllTimersAsync();
    const res = await pending;

    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(4);
    expect(res?.status).toBe(429);
  });

  it("honors a Retry-After longer than the old 15s cap, up to the new cap", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({
            status: 429,
            ok: false,
            headers: new Headers({ "retry-after": "20" }),
          });
        }
        return Promise.resolve({
          status: 200,
          ok: true,
          headers: new Headers(),
          json: async () => ({}),
        });
      }),
    );

    const { safeFetch } = await import("../sources/ats-utils");
    const start = Date.now();
    const pending = safeFetch("https://boards-api.greenhouse.io/v1/boards/slow-limiter/jobs");
    await vi.runAllTimersAsync();
    const res = await pending;
    const elapsed = Date.now() - start;

    expect(res?.status).toBe(200);
    expect(elapsed).toBeGreaterThanOrEqual(19_000);
  });

  it("bounds concurrency to HOST_LANE_COUNT instead of fully serializing every request", async () => {
    let active = 0;
    let maxActive = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        return new Promise((resolve) => {
          setTimeout(() => {
            active -= 1;
            resolve({
              status: 200,
              ok: true,
              headers: new Headers(),
              json: async () => ({}),
            });
          }, 5000);
        });
      }),
    );

    const { safeFetch } = await import("../sources/ats-utils");
    const host = "boards-api.greenhouse.io";

    const pending = Promise.all(
      Array.from({ length: 5 }, (_, i) => safeFetch(`https://${host}/v1/boards/company-${i}/jobs`)),
    );
    await vi.advanceTimersByTimeAsync(40_000);
    await pending;

    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(HOST_LANE_COUNT);
  });

  it("gives up on a single request before it can burn through the whole retry budget", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        status: 429,
        ok: false,
        headers: new Headers({ "retry-after": "40" }),
      }),
    );

    const { safeFetch } = await import("../sources/ats-utils");
    const pending = safeFetch("https://boards-api.greenhouse.io/v1/boards/stuck-host/jobs");
    await vi.runAllTimersAsync();
    const res = await pending;

    expect(vi.mocked(fetch).mock.calls.length).toBeLessThan(4);
    expect(res?.status).toBe(429);
  });

  it("does not make unrelated hosts wait behind a different host's queue", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        headers: new Headers(),
        json: async () => ({}),
      }),
    );

    const { safeFetch } = await import("../sources/ats-utils");

    const start = Date.now();
    const p1 = safeFetch("https://boards-api.greenhouse.io/v1/boards/acme/jobs");
    await vi.runAllTimersAsync();
    await p1;
    const p2 = safeFetch("https://api.lever.co/v0/postings/other-co");
    await vi.runAllTimersAsync();
    await p2;
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(1500);
  });
});
