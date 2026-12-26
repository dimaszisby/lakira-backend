type Windows = Map<string, { count: number; resetAt: number }>;

/**
 * Counts per key in a fixed window that starts at the key's first hit, in this
 * process's memory: what the rate limiters and the attempt counters count in
 * while Redis is not ready (ADR-0121), with the window they keep in Redis.
 * Synchronous, so each hit's count is its own, however many arrive at once.
 *
 * Two maps take turns. A new window goes into the current one, which steps back
 * once a window's length has passed and is dropped after another, when all it
 * holds has ended. So ended windows go a whole map at a time, and no hit scans
 * the keys (#435 J6).
 */
export class FixedWindowCounts {
  /**
   * Keys held at most, half of them in each map: about 7.5 MB. When the current
   * map is full it steps back early, and the oldest counts are forgotten rather
   * than new clients refused.
   */
  static readonly MAX_KEYS = 50_000;

  private current: Windows = new Map();
  private previous: Windows = new Map();
  private turnAt = 0;

  constructor(private windowMs: number) {}

  /** For a limiter, whose window is known only when it is initialised. */
  setWindow(windowMs: number): void {
    this.windowMs = windowMs;
  }

  /** Keys held now, ended ones that are not dropped yet included. */
  get size(): number {
    return this.current.size + this.previous.size;
  }

  /** Counts one hit; the count so far in this window, and when it ends. */
  hit(key: string, now = Date.now()): { count: number; resetAt: Date } {
    if (now >= this.turnAt) this.turn(now);
    let window = this.current.get(key) ?? this.previous.get(key);
    if (!window || window.resetAt <= now) {
      if (this.current.size >= FixedWindowCounts.MAX_KEYS / 2) this.turn(now);
      window = { count: 0, resetAt: now + this.windowMs };
      this.previous.delete(key);
      this.current.set(key, window);
    }
    window.count += 1;
    return { count: window.count, resetAt: new Date(window.resetAt) };
  }

  /** Takes one hit back, as a limiter that skips a request does. */
  undo(key: string): void {
    const window = this.current.get(key) ?? this.previous.get(key);
    if (window && window.count > 0) window.count -= 1;
  }

  forget(key: string): void {
    this.current.delete(key);
    this.previous.delete(key);
  }

  private turn(now: number): void {
    this.previous = this.current;
    this.current = new Map();
    this.turnAt = now + this.windowMs;
  }
}
