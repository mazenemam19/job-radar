import { describe, it, expect, afterEach, vi } from "vitest";

describe("Workable cooldown — same-run protection", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("isWorkableBlocked returns true immediately after markWorkable429, without waiting for a DB flush", async () => {
    const { markWorkable429, isWorkableBlocked } = await import("../sources/ats/run-state");

    expect(isWorkableBlocked("flaky-co")).toBe(false);
    markWorkable429("flaky-co");
    expect(isWorkableBlocked("flaky-co")).toBe(true);
  });

  it("does not block unrelated slugs", async () => {
    const { markWorkable429, isWorkableBlocked } = await import("../sources/ats/run-state");

    markWorkable429("flaky-co");
    expect(isWorkableBlocked("other-co")).toBe(false);
  });
});

describe("markWorkableSlugsBlocked24h — jittered expiry", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("gives each slug in the same batch a different expiry within [20h, 28h)", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);

    const randomSpy = vi.spyOn(Math, "random");
    randomSpy.mockReturnValueOnce(0);
    randomSpy.mockReturnValueOnce(1);

    const { markWorkableSlugsBlocked24h, isWorkableBlocked } =
      await import("../sources/ats/run-state");
    markWorkableSlugsBlocked24h(["slug-min", "slug-max"]);

    vi.setSystemTime(start + 20 * 3600e3 + 1);
    expect(isWorkableBlocked("slug-min")).toBe(false);
    expect(isWorkableBlocked("slug-max")).toBe(true);

    vi.setSystemTime(start + 28 * 3600e3 + 1);
    expect(isWorkableBlocked("slug-max")).toBe(false);
  });
});
