import type { MetricCategoryRepository } from "../../domain/repositories/MetricCategoryRepository.js";
import type { ListQuery, ListResult } from "../../domain/types.js";
import { MetricCategory } from "../../domain/entities/MetricCategory.js";
import type { CachePort } from "../../application/ports/CachePort.js";
import { buildCursorCacheKey } from "@/shared/cache/keys.js";
import { runInBackground } from "@/utils/background-tasks.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { cacheEntryName } from "@/utils/cache-entry-name.js";
import {
  METRIC_CATEGORY_CURSOR_FEATURE,
  METRIC_CATEGORY_CURSOR_VERSION,
} from "../../application/cache.constants.js";

const LIST_TTL_SECONDS = 300;

/** A category as the cache stores it: plain fields, dates as ISO strings. */
type CachedCategory = {
  id: string;
  userId: string;
  name: string;
  color: string;
  icon: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  metricCount: number;
};

type CachedPage = Omit<ListResult<MetricCategory>, "items"> & {
  items: CachedCategory[];
};

/**
 * The category repository with its list read through the cache. The application
 * layer names no cache key; the write use cases still invalidate through
 * `CachePort` (architecture-boundaries D-02).
 */
export class CachedMetricCategoryRepository implements MetricCategoryRepository {
  constructor(
    private inner: MetricCategoryRepository,
    private cache: CachePort,
  ) {}

  findById(userId: string, organizationId: string, id: string) {
    return this.inner.findById(userId, organizationId, id);
  }

  existsByName(
    userId: string,
    organizationId: string,
    name: string,
    exceptId?: string,
  ) {
    return this.inner.existsByName(userId, organizationId, name, exceptId);
  }

  create(
    userId: string,
    organizationId: string,
    data: { name: string; color?: string; icon?: string },
    tx?: PersistenceTransaction,
  ) {
    return this.inner.create(userId, organizationId, data, tx);
  }

  update(
    userId: string,
    organizationId: string,
    id: string,
    patch: Partial<{ name: string; color: string; icon: string }>,
  ) {
    return this.inner.update(userId, organizationId, id, patch);
  }

  delete(
    userId: string,
    organizationId: string,
    id: string,
    tx: PersistenceTransaction,
  ) {
    return this.inner.delete(userId, organizationId, id, tx);
  }

  async list(q: ListQuery): Promise<ListResult<MetricCategory>> {
    const key = buildCursorCacheKey({
      feature: METRIC_CATEGORY_CURSOR_FEATURE,
      version: METRIC_CATEGORY_CURSOR_VERSION,
      userId: q.userId,
      organizationId: q.organizationId,
      segments: [
        ["l", q.limit],
        ["s", q.sort],
        ["q", q.q ?? ""],
        ["fn", q.filter?.name ?? ""],
        ["after", q.after ?? ""],
        ["it", q.includeTotal ?? false],
      ],
    });
    if (this.cache.isEnabled()) {
      const cached = fromCache(await this.cache.get(key));
      if (cached) return cached;
    }
    const page = await this.inner.list(q);
    if (this.cache.isEnabled()) {
      // Stored after the answer, never ahead of it (#434 J62, ADR-0123). The
      // command is sent before this returns, so it is ordered ahead of any
      // later clear.
      const snapshot = toCache(page);
      runInBackground(
        "cache-write",
        () => this.cache.set(key, snapshot, LIST_TTL_SECONDS),
        { cache: cacheEntryName(key) },
      );
    }
    return page;
  }
}

// An entity keeps its fields in a private `props` and serializes as that, so
// the cache holds a snapshot and a hit is rebuilt into entities
// (category-list-cache-dates D-01).
const toCache = (page: ListResult<MetricCategory>): CachedPage => ({
  ...page,
  items: page.items.map((c) => ({
    id: c.id,
    userId: c.userId,
    name: c.name,
    color: c.color,
    icon: c.icon,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    deletedAt: c.deletedAt ? c.deletedAt.toISOString() : null,
    metricCount: c.metricCount,
  })),
});

/** Anything that is not a snapshot is a miss; the next read overwrites it. */
const fromCache = (value: unknown): ListResult<MetricCategory> | null => {
  const page = value as Partial<CachedPage> | null;
  if (!page || !Array.isArray(page.items)) return null;
  if (!page.items.every(isCachedCategory)) return null;
  return {
    ...(page as CachedPage),
    items: page.items.map((c) =>
      MetricCategory.fromPersistence({
        ...c,
        createdAt: new Date(c.createdAt),
        updatedAt: new Date(c.updatedAt),
        deletedAt: c.deletedAt ? new Date(c.deletedAt) : null,
      }),
    ),
  };
};

const isDateString = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));

const isCachedCategory = (value: unknown): value is CachedCategory => {
  const c = value as Partial<CachedCategory> | null;
  return (
    !!c &&
    typeof c.id === "string" &&
    typeof c.userId === "string" &&
    typeof c.name === "string" &&
    typeof c.color === "string" &&
    typeof c.icon === "string" &&
    isDateString(c.createdAt) &&
    isDateString(c.updatedAt) &&
    (c.deletedAt === null || isDateString(c.deletedAt)) &&
    typeof c.metricCount === "number"
  );
};
