/**
 * How long a rate limiter or an attempt counter waits on Redis before it counts
 * in memory instead (ADR-0121). `isReady` stays true on a socket that stopped
 * answering, or a Redis busy with a slow script or a fork, and node-redis 4 has
 * no command timeout of its own: without this, such a Redis held every limited
 * request until the socket died, as an outage did before #420.
 */
export const REDIS_COMMAND_DEADLINE_MS = 500;

/** What `withinDeadline` rejects with when the work did not settle in time. */
export class RedisDeadlineError extends Error {
  override readonly name = "RedisDeadlineError";
}

/**
 * Settles as `work` does, or rejects with a `RedisDeadlineError` after `ms`.
 * The work itself goes on; whatever it settles to later is ignored, never left
 * unhandled (both promises are handed to `Promise.race`).
 */
export const withinDeadline = async <T>(
  work: Promise<T>,
  ms: number = REDIS_COMMAND_DEADLINE_MS,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new RedisDeadlineError(`No answer from Redis in ${ms} ms`)),
      ms,
    );
    // A pending deadline never keeps a process, or a test run, alive.
    timer.unref();
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
};
