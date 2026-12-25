import logger from "@/utils/logger.js";
import { isRedisReady, redisClient } from "@/utils/redis-client.js";
import {
  REDIS_COMMAND_DEADLINE_MS,
  withinDeadline,
} from "@/utils/redis-deadline.js";
import { cacheEntryName } from "@/utils/cache-entry-name.js";

/**
 * Every cache call to Redis goes through this module (ADR-0123). Each command
 * is skipped while the client is not ready, given a deadline (`withinDeadline`),
 * and never throws: a Redis that hangs, or refuses writes, is a miss, or
 * nothing stored or deleted, and never a slow or failed request (#433, #434).
 * `architecture.test.ts` fails on any other file that imports `redisClient`,
 * apart from the limiters, the counters and the readiness probe.
 */

/**
 * What a cache call does to Redis. Each fails apart from the others: out of
 * memory, Redis refuses a store and still takes a delete, which frees memory;
 * after a failed snapshot it refuses both and still answers reads.
 */
export type CacheSide = "read" | "store" | "delete";

const LINES: Record<CacheSide, { down: string; up: string }> = {
  read: {
    down: "[CACHE] Redis not answering reads; serving uncached.",
    up: "[CACHE] Redis answering reads again.",
  },
  store: {
    down: "[CACHE] Redis not answering or refusing stores; answers are not cached.",
    up: "[CACHE] Redis storing again.",
  },
  delete: {
    down: "[CACHE] Redis not answering or refusing deletes; an entry a failed clear left stays until its TTL.",
    up: "[CACHE] Redis deleting again.",
  },
};

/**
 * Whether each side of the cache is failing. Shared, so an episode is one
 * warning and one recovery line a side for the process, never one per request,
 * as the limiters' switch is (ADR-0121). One switch for every call flapped on a
 * Redis refusing writes: each read logged a recovery and each write a new
 * warning; one for reads and one for writes flapped out of memory, between a
 * refused store and an allowed delete.
 */
export class CacheMode {
  private failing: Record<CacheSide, boolean> = {
    read: false,
    store: false,
    delete: false,
  };

  /** Called on every failed call; logs only the first of its side. */
  failed(side: CacheSide, meta: Record<string, unknown>): void {
    if (this.failing[side]) return;
    this.failing[side] = true;
    logger.warn(LINES[side].down, meta);
  }

  /** Called on every call Redis answered; logs only the first after a failure. */
  answered(side: CacheSide): void {
    if (!this.failing[side]) return;
    this.failing[side] = false;
    logger.info(LINES[side].up);
  }
}

const processCacheMode = new CacheMode();

type Attempt<T> = { ok: true; value: T } | { ok: false };

type CacheOp = "read" | "scan" | "write" | "delete";

/**
 * The side a command's failure opens, and the side its success ends. A SCAN
 * is part of a clear, so its failure is a delete episode, and its success ends
 * nothing: on the read side a slow SCAN reported reads failing while GET
 * answered, and on the delete side a working SCAN ended the episode of a DEL
 * Redis refused, once a walk (#433 review).
 */
const SIDES: Record<CacheOp, { fails: CacheSide; answers?: CacheSide }> = {
  read: { fails: "read", answers: "read" },
  scan: { fails: "delete" },
  write: { fails: "store", answers: "store" },
  delete: { fails: "delete", answers: "delete" },
};

/**
 * Runs one command within the deadline; a timeout or an error is `ok: false`. A
 * clear always gets the whole one, even from a Redis known to be silent: a walk
 * given up early leaves old entries showing until their TTL (#447 H63).
 */
const attempt = async <T>(
  op: CacheOp,
  entry: string,
  command: () => Promise<T>,
  mode: CacheMode,
): Promise<Attempt<T>> => {
  const { fails, answers } = SIDES[op];
  try {
    const value = await withinDeadline(
      command(),
      fails === "delete" ? REDIS_COMMAND_DEADLINE_MS : undefined,
    );
    if (answers) mode.answered(answers);
    return { ok: true, value };
  } catch (err) {
    // Named, never printed: a key holds request text.
    mode.failed(fails, { op, entry, err });
    return { ok: false };
  }
};

/** The cached string, or `null` for a miss, a timeout or an error. */
export const readCache = async (
  key: string,
  mode: CacheMode = processCacheMode,
): Promise<string | null> => {
  if (!isRedisReady()) return null;
  const reply = await attempt(
    "read",
    cacheEntryName(key),
    () => redisClient.get(key),
    mode,
  );
  return reply.ok ? reply.value : null;
};

/** Stores `value` for `ttlSec`; whether Redis took it. */
export const writeCache = async (
  key: string,
  value: string,
  ttlSec: number,
  mode: CacheMode = processCacheMode,
): Promise<boolean> => {
  if (!isRedisReady()) return false;
  const entry = cacheEntryName(key);
  const reply = await attempt(
    "write",
    entry,
    () => redisClient.setEx(key, ttlSec, value),
    mode,
  );
  if (reply.ok) logger.info(`[CACHE] stored ${entry} (TTL: ${ttlSec}s)`);
  return reply.ok;
};

/** Deletes one entry; whether Redis answered. */
export const deleteCacheKey = async (
  key: string,
  mode: CacheMode = processCacheMode,
): Promise<boolean> => {
  if (!isRedisReady()) return false;
  const entry = cacheEntryName(key);
  const reply = await attempt(
    "delete",
    entry,
    () => redisClient.del(key),
    mode,
  );
  if (reply.ok) logger.info(`[CACHE] invalidated ${entry}`);
  return reply.ok;
};

/**
 * Keys SCAN examines per call. SCAN steps through the whole keyspace whatever
 * MATCH says, so a walk costs (all keys / this) round trips however few keys
 * match: at 100 a log write waited on about 6,000 of them with 100k keys in
 * Redis (#240, ADR-0087).
 */
const SCAN_PAGE_SIZE = 1000;

/**
 * How long one walk may take in all. Each round trip has the deadline, but a
 * Redis answering just inside it, page after page, held a committed write for
 * as many deadlines as the keyspace has pages (#433 review). Past this, the
 * walk stops, as a failed round trip does.
 */
export const WALK_BUDGET_MS = 4 * REDIS_COMMAND_DEADLINE_MS;

/**
 * Deletes every entry matching `pattern`, with SCAN so Redis is never blocked.
 * Each round trip has the deadline, and the walk `WALK_BUDGET_MS`; a failed
 * round trip, or the budget spent, ends it, leaving the entries it did not
 * reach until their TTL. Whether the walk finished. A caller with several patterns starts every walk at once
 * (`Promise.all`): they pipeline on the one connection.
 */
export const deleteCacheByPattern = async (
  pattern: string,
  mode: CacheMode = processCacheMode,
): Promise<boolean> => {
  if (!isRedisReady()) return false;
  // Named, not printed: the deleted keys hold request text.
  const name = cacheEntryName(pattern);
  const stopAt = Date.now() + WALK_BUDGET_MS;
  let cursor = 0;
  let deleted = 0;
  do {
    if (Date.now() >= stopAt) {
      mode.failed("delete", { op: "scan", entry: name, reason: "budget" });
      return false;
    }
    const page = await attempt(
      "scan",
      name,
      () => redisClient.scan(cursor, { MATCH: pattern, COUNT: SCAN_PAGE_SIZE }),
      mode,
    );
    if (!page.ok) return false;
    cursor = Number(page.value.cursor);
    const keys = page.value.keys;
    if (keys.length > 0) {
      const del = await attempt(
        "delete",
        name,
        () => redisClient.del(keys),
        mode,
      );
      if (!del.ok) return false;
      deleted += keys.length;
    }
  } while (cursor !== 0);

  // One line for the whole scan, not one per page (v6-small-items).
  logger.info(
    deleted > 0
      ? `[CACHE] invalidated ${deleted} entries matching ${name}`
      : `[CACHE] no entries matching ${name}`,
  );
  return true;
};
