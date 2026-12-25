/**
 * How long a caller waits on Redis before it goes on without it (ADR-0121).
 * `isReady` stays true on a socket that stopped answering, or a Redis busy with a
 * slow script or a fork, and node-redis 4 has no command timeout of its own:
 * without this, such a Redis held every limited request until the socket died,
 * as an outage did before #420.
 */
export const REDIS_COMMAND_DEADLINE_MS = 500;

/**
 * The same, once a command has gone unanswered: Redis has shown it is silent, and
 * a login sends it four commands in a row, which took over 2 s (#447 H63).
 */
export const REDIS_SILENT_DEADLINE_MS = 50;

/**
 * Whether the last word from Redis was a missed deadline. One flag, as the process
 * has one client. Any command that completes clears it, one that missed its own
 * deadline included.
 */
let redisSilent = false;

/** What `withinDeadline` rejects with when the work did not settle in time. */
export class RedisDeadlineError extends Error {
  override readonly name = "RedisDeadlineError";
}

/**
 * Settles as `work` does, or rejects with a `RedisDeadlineError` after `ms`:
 * `REDIS_COMMAND_DEADLINE_MS`, or `REDIS_SILENT_DEADLINE_MS` while Redis is
 * silent. A caller that loses something by giving up early names its `ms`, as a
 * cache clear does. The work itself goes on; what it settles to later only tells
 * that Redis answers again, and is never left unhandled.
 */
export const withinDeadline = async <T>(
  work: Promise<T>,
  ms: number = redisSilent
    ? REDIS_SILENT_DEADLINE_MS
    : REDIS_COMMAND_DEADLINE_MS,
): Promise<T> => {
  work.then(
    () => {
      redisSilent = false;
    },
    // A failure is the caller's to handle, and a dropped socket is no answer.
    () => undefined,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      redisSilent = true;
      reject(new RedisDeadlineError(`No answer from Redis in ${ms} ms`));
    }, ms);
    // A pending deadline never keeps a process, or a test run, alive.
    timer.unref();
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
};
