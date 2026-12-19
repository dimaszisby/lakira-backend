import { describe, it, expect } from "@jest/globals";
import { FixedWindowCounts } from "@/utils/fixed-window-counts.js";

// ADR-0121: what a limiter or an attempt counter counts in while Redis is not
// ready, in the window the Redis script keeps: from a key's first hit.
describe("FixedWindowCounts", () => {
  const T0 = 1_000_000;

  it("counts a key's hits in a window that starts at its first", () => {
    const counts = new FixedWindowCounts(60_000);

    expect(counts.hit("k", T0)).toEqual({
      count: 1,
      resetAt: new Date(T0 + 60_000),
    });
    expect(counts.hit("k", T0 + 59_999).count).toBe(2);
    expect(counts.hit("other", T0 + 1).count).toBe(1);
  });

  it("starts a new window once the last has ended", () => {
    const counts = new FixedWindowCounts(60_000);
    counts.hit("k", T0);
    counts.hit("k", T0 + 1);

    expect(counts.hit("k", T0 + 60_000)).toEqual({
      count: 1,
      resetAt: new Date(T0 + 120_000),
    });
  });

  it("takes a hit back, never below zero, and forgets a key", () => {
    const counts = new FixedWindowCounts(60_000);
    counts.hit("k", T0);
    counts.undo("k");
    counts.undo("k");

    expect(counts.hit("k", T0 + 1).count).toBe(1);
    counts.forget("k");
    expect(counts.hit("k", T0 + 2).count).toBe(1);
  });

  it("uses the window a limiter sets when it is initialised", () => {
    const counts = new FixedWindowCounts(60_000);
    counts.setWindow(1_000);

    expect(counts.hit("k", T0).resetAt).toEqual(new Date(T0 + 1_000));
  });

  it("sweeps ended windows once it holds many keys, and keeps live ones", () => {
    const counts = new FixedWindowCounts(1_000);
    for (let i = 0; i < FixedWindowCounts.SWEEP_AT; i += 1) {
      counts.hit(`old-${i}`, T0);
    }
    counts.hit("live", T0 + 500);

    // Past the old windows' end: this hit sweeps them, and the live one stays.
    counts.hit("new", T0 + 1_000);

    expect(counts.hit("live", T0 + 1_001).count).toBe(2);
    expect(counts.hit("old-0", T0 + 1_002).count).toBe(1);
  });
});
