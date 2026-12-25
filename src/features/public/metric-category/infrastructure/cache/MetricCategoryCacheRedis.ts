import { CachePort } from "../../application/ports/CachePort.js";
import { isRedisReady } from "@/utils/redis-client.js";
import {
  deleteCacheByPattern,
  deleteCacheKey,
  readCache,
  writeCache,
} from "@/shared/cache/redis-cache.js";
import { logCacheInvalidation } from "@/shared/cache/logging.js";
import { readCachedJson } from "@/shared/cache/read.js";
import {
  categoryEntryKey,
  categoryListPattern,
} from "../../application/cache.constants.js";

export class MetricCategoryCacheRedis implements CachePort {
  constructor(private defaultTtlSeconds = 300) {}

  isEnabled(): boolean {
    return isRedisReady();
  }

  async get<T>(key: string): Promise<T | null> {
    const value = await readCache(key);
    if (!value) return null;
    const cached = readCachedJson(value, key);
    return cached.ok ? (cached.value as T) : null;
  }

  async set<T>(key: string, value: T, ttlSec?: number): Promise<void> {
    await writeCache(
      key,
      JSON.stringify(value),
      ttlSec ?? this.defaultTtlSeconds,
    );
  }

  async delete(key: string): Promise<void> {
    await deleteCacheKey(key);
  }

  // Never throws: the write it follows has committed, and a 500 would invite a
  // retry that writes again (#434 J62, J44). A failed clear is logged by the
  // cache module, and leaves entries until their TTL (ADR-0123).
  async delByPattern(pattern: string): Promise<void> {
    if (await deleteCacheByPattern(pattern)) {
      logCacheInvalidation("metric-category-cache", { pattern });
    }
  }

  /**
   * The user's lists and these categories' entries: each shows how many metrics a category
   * holds, so the metric feature clears them when a write changes that (#437 J42).
   */
  async invalidateCategories(
    userId: string,
    organizationId: string,
    categoryIds: string[],
  ): Promise<void> {
    await Promise.all([
      this.delByPattern(categoryListPattern(userId, organizationId)),
      ...categoryIds.map((id) =>
        this.delete(categoryEntryKey(organizationId, userId, id)),
      ),
    ]);
  }
}
