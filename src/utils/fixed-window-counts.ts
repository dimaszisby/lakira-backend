/**
 * Counts per key in a fixed window that starts at the key's first hit, in this
 * process's memory: what the rate limiters and the attempt counters count in
 * while Redis is not ready (ADR-0121), with the window they keep in Redis.
 * Synchronous, so each hit's count is its own, however many arrive at once.
 */
export class FixedWindowCounts {
  /** Keys held before expired ones are swept: a bound on the sweep's cost. */
  static readonly SWEEP_AT = 10_000;

  private readonly windows = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(private windowMs: number) {}

  /** For a limiter, whose window is known only when it is initialised. */
  setWindow(windowMs: number): void {
    this.windowMs = windowMs;
  }

  /** Counts one hit; the count so far in this window, and when it ends. */
  hit(key: string, now = Date.now()): { count: number; resetAt: Date } {
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      if (this.windows.size >= FixedWindowCounts.SWEEP_AT) this.sweep(now);
      window = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, window);
    }
    window.count += 1;
    return { count: window.count, resetAt: new Date(window.resetAt) };
  }

  /** Takes one hit back, as a limiter that skips a request does. */
  undo(key: string): void {
    const window = this.windows.get(key);
    if (window && window.count > 0) window.count -= 1;
  }

  forget(key: string): void {
    this.windows.delete(key);
  }

  private sweep(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}
