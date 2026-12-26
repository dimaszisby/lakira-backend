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

  // #435 J6: the counts had no limit, and past 10,000 keys each new one scanned them all.
  it("never holds more than its limit, and forgets the oldest first", () => {
    const { MAX_KEYS } = FixedWindowCounts;
    const counts = new FixedWindowCounts(60_000);
    let largest = 0;

    for (let i = 0; i < 2 * MAX_KEYS + 1; i += 1) {
      counts.hit(`k-${i}`, T0);
      if (counts.size > largest) largest = counts.size;
    }

    expect(largest).toBe(MAX_KEYS);
    // The newest half of the limit is always kept.
    const newest = 2 * MAX_KEYS;
    expect(counts.hit(`k-${newest}`, T0 + 1).count).toBe(2);
    expect(counts.hit(`k-${newest - MAX_KEYS / 2}`, T0 + 1).count).toBe(2);
    expect(counts.hit("k-0", T0 + 1).count).toBe(1);
  });

  it("drops ended windows, and keeps the live ones", () => {
    const counts = new FixedWindowCounts(1_000);
    for (let i = 0; i < 100; i += 1) counts.hit(`old-${i}`, T0);
    counts.hit("live", T0 + 500);

    // Past the old windows' end; the live one's has 499 ms left.
    expect(counts.hit("live", T0 + 1_001).count).toBe(2);
    expect(counts.hit("old-0", T0 + 1_002).count).toBe(1);
    counts.hit("later", T0 + 2_001);
    // "old-0" again, "later", and "live", dropped with its map one window on.
    expect(counts.size).toBeLessThanOrEqual(3);
  });

  it("takes back and forgets a key whose window began before the last drop", () => {
    const counts = new FixedWindowCounts(1_000);
    counts.hit("first", T0);
    counts.hit("k", T0 + 500);
    counts.hit("k", T0 + 501);
    counts.hit("other", T0 + 1_001);

    counts.undo("k");
    expect(counts.hit("k", T0 + 1_002).count).toBe(2);
    counts.forget("k");
    expect(counts.hit("k", T0 + 1_003).count).toBe(1);
  });

  it("answers as one map with no limit would, below its limit", () => {
    const WINDOW = 1_000;
    const counts = new FixedWindowCounts(WINDOW);
    const reference = new Map<string, { count: number; resetAt: number }>();
    // A fixed seed, so a failure repeats.
    let seed = 435;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };

    let now = T0;
    const answers: unknown[] = [];
    const expected: unknown[] = [];
    for (let i = 0; i < 20_000; i += 1) {
      // Mostly close together; now and then a gap of up to three windows.
      now += Math.floor(random() * (random() < 0.01 ? 3 * WINDOW : 4));
      const key = `k-${Math.floor(random() * 50)}`;
      let window = reference.get(key);
      if (!window || window.resetAt <= now) {
        window = { count: 0, resetAt: now + WINDOW };
        reference.set(key, window);
      }
      window.count += 1;
      expected.push([key, window.count, window.resetAt]);
      const { count, resetAt } = counts.hit(key, now);
      answers.push([key, count, resetAt.getTime()]);
    }

    expect(answers).toEqual(expected);
  });
});
