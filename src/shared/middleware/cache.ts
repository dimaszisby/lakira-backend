import { Response, NextFunction } from "express";
import { isRedisReady } from "@/utils/redis-client.js";
import { readCache, writeCache } from "@/shared/cache/redis-cache.js";
import logger from "@/utils/logger.js";
import { runInBackground } from "@/utils/background-tasks.js";
import { cacheEntryName } from "@/utils/cache-entry-name.js";
import { readCachedJson } from "@/shared/cache/read.js";
import { env } from "@/config/envManager.js";
import { AuthRequest } from "@/types/request.context.js";

export type KeyGenerator = (req: AuthRequest) => string;

export type CacheMiddlewareOptions = {
  /** Skip cache middleware in test environments (default: true) */
  disableInTest?: boolean;
};

export const cacheMiddleware =
  (
    keyGenerator: KeyGenerator,
    duration: number,
    options: CacheMiddlewareOptions = {},
  ) =>
  async (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const disableInTest = options.disableInTest ?? true;
    if (disableInTest && env.NODE_ENV === "test") {
      return next();
    }
    // Redis down or reconnecting: serve uncached, without an error line per
    // request (ADR-0121).
    if (!isRedisReady()) {
      return next();
    }

    try {
      const key = keyGenerator(req);
      // The key holds request text (a cursor key carries the search), so log
      // lines name the entry and never print the key.
      const entry = cacheEntryName(key);
      // A miss on a timeout or an error too: a Redis that hangs or refuses
      // costs at most the deadline, never the request (ADR-0123).
      const cachedData = await readCache(key);

      if (cachedData) {
        // An entry that does not parse is a miss, logged by name: the next
        // 200 overwrites it.
        const cached = readCachedJson(cachedData, key);
        if (cached.ok) {
          logger.info(`[CACHE] hit ${entry}`);
          res.status(200).json(cached.value);
          return;
        }
      } else {
        logger.info(`[CACHE] miss ${entry}`);
      }

      // A hit is replayed as a 200 (above), so only a 200 may be stored. Error
      // bodies reach this wrapper too: sendError writes through res.json.
      const originalJson = res.json.bind(res);
      res.json = ((data: unknown) => {
        if (res.statusCode === 200) {
          runInBackground(
            "cache-write",
            async () => {
              await writeCache(key, JSON.stringify(data), duration);
            },
            { cache: entry },
          );
        }

        return originalJson(data);
      }) as typeof res.json;

      next();
    } catch (error) {
      logger.error("[CACHE ERROR] Cache middleware error:", error);
      next();
    }
  };

export default cacheMiddleware;
