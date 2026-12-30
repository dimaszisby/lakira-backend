import { MetricCategoryRepositorySequelize } from "./infrastructure/persistence/repositories/MetricCategoryRepositorySequelize.js";
import { MetricCategoryCacheRedis } from "./infrastructure/cache/MetricCategoryCacheRedis.js";
import { CachedMetricCategoryRepository } from "./infrastructure/cache/CachedMetricCategoryRepository.js";
import { CreateCategory } from "./application/use-cases/CreateCategory.js";
import { UpdateCategory } from "./application/use-cases/UpdateCategory.js";
import { DeleteCategory } from "./application/use-cases/DeleteCategory.js";
import { GenerateDummyCategories } from "./application/use-cases/GenerateDummyCategories.js";
import { ListCategories } from "./application/queries/ListCategories.js";
import { GetCategory } from "./application/queries/GetCategory.js";
import { MetricCategoryFactory } from "./domain/services/MetricCategoryFactory.js";
import type { MetricCategoryRepository } from "./domain/repositories/MetricCategoryRepository.js";
import type { CachePort } from "./application/ports/CachePort.js";
import type { MetricCacheInvalidationPort } from "./application/ports/MetricCacheInvalidationPort.js";
import type { CategoryMetricsPort } from "./application/ports/CategoryMetricsPort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";

/** What src/composition/ supplies: another feature's adapters (metric-access-wiring D-01, D-03). */
export type MetricCategoryFeatureDeps = {
  /** The metric feature's caches, which hold the category's name, icon and color (#424). */
  metricCache: MetricCacheInvalidationPort;
  /** The metrics a deleted category leaves without one (ADR-0158). */
  categoryMetrics: CategoryMetricsPort;
};

export type MetricCategoryFeatureOverrides = {
  repo?: MetricCategoryRepository;
  cache?: CachePort;
  tx?: TransactionPort;
};

export const buildMetricCategoryFeature = (
  { metricCache, categoryMetrics }: MetricCategoryFeatureDeps,
  overrides: MetricCategoryFeatureOverrides = {},
) => {
  const repo = overrides.repo ?? new MetricCategoryRepositorySequelize();
  const cache = overrides.cache ?? new MetricCategoryCacheRedis();
  const factory = new MetricCategoryFactory();
  const tx = overrides.tx ?? new SequelizeTransactionPort();

  return {
    createCategory: new CreateCategory(repo, cache),
    listCategories: new ListCategories(
      new CachedMetricCategoryRepository(repo, cache),
    ),
    getCategory: new GetCategory(repo),
    updateCategory: new UpdateCategory(repo, cache, metricCache),
    deleteCategory: new DeleteCategory(
      repo,
      cache,
      metricCache,
      categoryMetrics,
      tx,
    ),
    generateDummyCategories: new GenerateDummyCategories(
      repo,
      cache,
      factory,
      tx,
    ),
  };
};

/** What `buildMetricCategoryFeature` builds: the type a router and its controller are handed (ADR-0072). */
export type MetricCategoryFeature = ReturnType<
  typeof buildMetricCategoryFeature
>;
