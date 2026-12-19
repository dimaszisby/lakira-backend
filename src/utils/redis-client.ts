import { createClient, RedisClientType } from "redis";
import logger from "./logger.js";
import { env } from "../config/envManager.js";
import { cacheEntryName } from "./cache-entry-name.js";

/**
 * Retry budget before we stop trying to reach Redis.
 *
 * Delay per attempt is `min(retries * 50, 2000)` ms, so the total window is
 * `50 * N(N-1)/2` while under the 2000ms cap (which is only reached at attempt 40).
 * 35 attempts is therefore ~29.8s — long enough to ride out a Redis restart or a
 * cold start, short enough that a genuinely unreachable Redis surfaces promptly.
 */
const MAX_RECONNECT_RETRIES = 35;

/**
 * Set once the strategy below gives up. This is what separates "Redis hiccuped"
 * from "Redis is gone": node-redis emits `error` on *every* failed attempt, so the
 * error handler alone cannot tell the two apart.
 */
let reconnectExhausted = false;

/** What the process does when a required Redis is gone for good (#319 Y67). */
let givenUpHandler: (() => void) | undefined;

/**
 * Registers what to run when Redis is required and the retry budget is spent:
 * the API hands in its shutdown. A process that registers nothing, the email
 * worker, keeps running. The last registration wins.
 */
export const onRedisGivenUp = (handler: () => void): void => {
  givenUpHandler = handler;
};

/**
 * Returning a number schedules another attempt; returning an Error stops retrying.
 * That is node-redis v4's documented mechanism, and using it is what lets the retry
 * budget above exist at all.
 */
const reconnectStrategy = (retries: number): number | Error => {
  if (retries >= MAX_RECONNECT_RETRIES) {
    reconnectExhausted = true;
    return new Error(
      `Redis unreachable after ${MAX_RECONNECT_RETRIES} attempts (~30s)`,
    );
  }
  return Math.min(retries * 50, 2000);
};

/**
 * A command sent while the client is not ready fails at once, rather than waiting
 * in the offline queue until the reconnect budget gives up, about 30 s: every
 * caller tests `isRedisReady()` first and has a path without Redis (ADR-0121).
 */
const redisConfig = env.REDIS_URL
  ? {
      url: env.REDIS_URL,
      disableOfflineQueue: true,
      socket: {
        reconnectStrategy,
      },
    }
  : {
      disableOfflineQueue: true,
      socket: {
        host: env.REDIS_HOST || "127.0.0.1",
        port: Number(env.REDIS_PORT) || 6379,
        reconnectStrategy,
      },
      ...(env.REDIS_PASSWORD && { password: env.REDIS_PASSWORD }),
    };

// Create Redis Client
const redisClient: RedisClientType = createClient(redisConfig);

/**
 * Whether a command sent now can be answered: connected, and not reconnecting.
 * `isOpen` is true from the moment `connect()` is called, through every
 * reconnect, so it said yes during an outage and every caller waited on it
 * (#420, ADR-0121). `disconnectRedis` alone reads `isOpen`: it closes what was opened.
 */
const isRedisReady = (): boolean => redisClient.isReady;

const isTestEnv = env.NODE_ENV === "test";
const redisIntegrationEnabled = env.ENABLE_REDIS_INTEGRATION;

/**
 * Redis errors are logged but are NOT fatal on their own.
 *
 * This used to exit the process on the first error event, which meant the reconnect
 * strategy above could never run a single retry — node-redis emits `error` on every
 * failed attempt, including the first. A momentary blip killed the process. Giving up
 * now waits for the retry budget to be exhausted, and then runs the process's own
 * shutdown, if it registered one (#319 Y67).
 */
redisClient.on("error", (err: Error) => {
  logger.error("[REDIS - ERROR] Redis Connection Error:", err);

  if (!reconnectExhausted || isTestEnv) return;

  if (env.REDIS_REQUIRED) {
    // The process stops through its own shutdown, which drains, flushes the logs
    // and exits within its deadline (ADR-0076). Exiting here skipped all of that,
    // and took down the email worker, which uses no Redis (#319 Y67).
    if (givenUpHandler) {
      logger.error(
        "[REDIS] Giving up: Redis is required and unreachable after the retry budget. Shutting down.",
      );
      givenUpHandler();
      return;
    }
    logger.warn(
      "[REDIS] Giving up on Redis; this process registered no shutdown for it, so it keeps running.",
    );
    return;
  }

  logger.warn(
    "[REDIS] Redis unreachable after the retry budget; continuing without Redis (REDIS_REQUIRED=false).",
  );
});

redisClient.on("connect", () => {
  // A successful connect earns a fresh retry budget for any future outage.
  reconnectExhausted = false;
  logger.info("[REDIS] Connected to Redis");
});
redisClient.on("reconnecting", () =>
  logger.warn("[REDIS] Reconnecting to Redis..."),
);
redisClient.on("end", () => logger.warn("[REDIS] Redis connection closed."));

// Ensure connection before exporting
const connectRedis = async () => {
  try {
    const shouldConnect = !isTestEnv || redisIntegrationEnabled;

    if (shouldConnect) {
      await redisClient.connect();
      logger.info(
        `[REDIS] Redis connection established${
          redisIntegrationEnabled && isTestEnv ? " (tests opted in)" : ""
        }.`,
      );
    } else {
      logger.info("[REDIS] Skipping Redis connection in test environment.");
    }
  } catch (err) {
    // Deliberately does not exit. The initial connect rejects once the strategy gives
    // up, and the error handler above owns that decision — having both exit meant two
    // racing paths for the same failure.
    logger.error("[ERROR] Redis connection failed:", err);
    if (!env.REDIS_REQUIRED) {
      logger.warn("[REDIS] Continuing without Redis connection.");
    }
  }
};

// Graceful Shutdown Hook
const disconnectRedis = async () => {
  try {
    if (!redisClient.isOpen) {
      logger.info("[PROCESS] Redis client already closed.");
      return;
    }
    // Reconnecting: QUIT would be refused with no offline queue (ADR-0121), so
    // the connection attempt is dropped instead.
    if (!redisClient.isReady) {
      await redisClient.disconnect();
      logger.info("[PROCESS] Redis client disconnected.");
      return;
    }
    await redisClient.quit();
    logger.info("[PROCESS] Redis client disconnected.");
  } catch (error) {
    logger.error("[ERROR] closing Redis connection:", error);
  }
};

/**
 * Invalidates the Redis cache for the given key.
 * @param key - The cache key to invalidate.
 */
const invalidateCache = async (key: string) => {
  if (isRedisReady()) {
    await redisClient.del(key);
    logger.info(`[CACHE] invalidated ${cacheEntryName(key)}`);
  }
};

/**
 * Keys SCAN examines per call. SCAN steps through the whole keyspace whatever
 * MATCH says, so a walk costs (all keys / this) round trips however few keys
 * match: at 100 a log write waited on about 6,000 of them with 100k keys in
 * Redis (#240, ADR-0087).
 */
const SCAN_PAGE_SIZE = 1000;

/**
 * Invalidates Redis cache keys matching a given pattern.
 * Uses SCAN to avoid blocking the server on large datasets. A caller with
 * several patterns starts every walk at once (`Promise.all`): they pipeline on
 * the one connection, rather than each waiting for the one before.
 * @param pattern - The pattern to match cache keys (e.g., 'metrics:user123:*').
 */
const invalidateCacheByPattern = async (pattern: string) => {
  if (isRedisReady()) {
    // Named, not printed: the deleted keys hold request text.
    const name = cacheEntryName(pattern);
    let cursor = 0;
    let deleted = 0;
    do {
      const scanResult = await redisClient.scan(cursor, {
        MATCH: pattern,
        COUNT: SCAN_PAGE_SIZE,
      });
      cursor = Number(scanResult.cursor);
      const keys = scanResult.keys;

      if (keys.length > 0) {
        await redisClient.del(keys);
        deleted += keys.length;
      }
    } while (cursor !== 0);

    // One line for the whole scan, not one per page (v6-small-items).
    logger.info(
      deleted > 0
        ? `[CACHE] invalidated ${deleted} entries matching ${name}`
        : `[CACHE] no entries matching ${name}`,
    );
  }
};

// Auto-connect on import. Nothing awaits it: it catches its own failure, and
// the client's error handler decides whether the process stops.
void connectRedis();

export {
  redisClient,
  isRedisReady,
  disconnectRedis,
  invalidateCache,
  invalidateCacheByPattern,
};
