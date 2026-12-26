export type CheckStatus = "ok" | "fail";

export type ReadinessResult<K extends string> = {
  /** Every required check passed: the process can serve. */
  ready: boolean;
  /** Every check passed, the optional ones too. */
  ok: boolean;
  checks: Record<K, CheckStatus>;
};

export type ReadinessProbeOptions<K extends string> = {
  /** One function per dependency. It passes by resolving and fails by rejecting. */
  checks: Record<K, () => Promise<unknown>>;
  /** Checks the process serves without: a failure is reported, and it stays ready. */
  optional?: readonly NoInfer<K>[];
  /** How long one check may take before it is reported as failed. */
  timeoutMs: number;
  /** How long a result is served before the checks run again. */
  windowMs: number;
  now?: () => number;
};

/**
 * The readiness probe is unauthenticated and sits ahead of the rate limiter, so what
 * one call costs is what a flood of calls costs. This bounds it: any number of callers
 * get at most one run of the checks per window, never two at once, and a check that is
 * still hanging from an earlier run is not started again.
 *
 * A failed result is held for the window like a good one. Without that the bound would
 * disappear exactly when a dependency is down (kit production-readiness, D-03).
 */
export const createReadinessProbe = <K extends string>({
  checks,
  optional = [],
  timeoutMs,
  windowMs,
  now = () => Date.now(),
}: ReadinessProbeOptions<K>): (() => Promise<ReadinessResult<K>>) => {
  const names = Object.keys(checks) as K[];
  const unsettled = new Set<K>();
  let cached: { at: number; result: ReadinessResult<K> } | undefined;
  let running: Promise<ReadinessResult<K>> | undefined;

  const runOne = (name: K): Promise<CheckStatus> => {
    if (unsettled.has(name)) return Promise.resolve("fail");

    unsettled.add(name);
    // Inside `then`, so a check that throws before returning a promise is a rejection.
    const check = Promise.resolve()
      .then(() => checks[name]())
      .finally(() => unsettled.delete(name));

    return new Promise<CheckStatus>((resolve) => {
      const timer = setTimeout(() => resolve("fail"), timeoutMs);
      check
        .then(
          () => resolve("ok"),
          () => resolve("fail"),
        )
        .finally(() => clearTimeout(timer));
    });
  };

  const runAll = async (): Promise<ReadinessResult<K>> => {
    const statuses = await Promise.all(names.map(runOne));
    const failed = names.filter((_, i) => statuses[i] === "fail");
    const result = {
      ready: failed.every((name) => optional.includes(name)),
      ok: failed.length === 0,
      checks: Object.fromEntries(
        names.map((name, i) => [name, statuses[i]]),
      ) as Record<K, CheckStatus>,
    };
    cached = { at: now(), result };
    return result;
  };

  return () => {
    if (cached) {
      const age = now() - cached.at;
      // A negative age means the clock was set back; do not trust the entry.
      if (age >= 0 && age < windowMs) return Promise.resolve(cached.result);
    }
    running ??= runAll().finally(() => {
      running = undefined;
    });
    return running;
  };
};
