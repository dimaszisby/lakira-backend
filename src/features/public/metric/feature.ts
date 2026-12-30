import { MetricRepositorySequelize } from "./infrastructure/persistence/repositories/MetricRepositorySequelize.js";
import { MetricCacheRedis } from "./infrastructure/cache/MetricCacheRedis.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import { UpdateMetric } from "./application/use-cases/UpdateMetric.js";
import { DeleteMetric } from "./application/use-cases/DeleteMetric.js";
import { GenerateDummyMetrics } from "./application/use-cases/GenerateDummyMetrics.js";
import { GetMetricDetail } from "./application/queries/GetMetricDetail.js";
import { CreateMetric } from "./application/use-cases/CreateMetric.js";
import { ListMetrics } from "./application/queries/ListMetrics.js";
import { MetricReadRepositorySequelize } from "./infrastructure/persistence/repositories/MetricReadRepositorySequelize.js";
import type { MetricRepository } from "./domain/repositories/MetricRepository.js";
import type { MetricReadRepository } from "./application/ports/MetricReadRepository.js";
import type { CachePort } from "./application/ports/CachePort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { MetricSettingsPort } from "./application/ports/MetricSettingsPort.js";
import type { RelatedCaches } from "./application/ports/RelatedCachesPort.js";
import { ClearMetricCaches } from "./application/clear-metric-caches.js";

/**
 * What src/composition/ supplies: another feature's adapter (metric-access-wiring
 * D-03). The settings row a new metric gets is metric-settings' to write (ADR-0115).
 */
export type MetricFeatureDeps = {
  settings: MetricSettingsPort;
  /** The other features' caches that show a metric (#437). */
  relatedCaches: RelatedCaches;
};

export type MetricFeatureOverrides = {
  repo?: MetricRepository;
  readRepo?: MetricReadRepository;
  cache?: CachePort;
  tx?: TransactionPort;
};

export const buildMetricFeature = (
  { settings, relatedCaches }: MetricFeatureDeps,
  overrides: MetricFeatureOverrides = {},
) => {
  const repo = overrides.repo ?? new MetricRepositorySequelize();
  const caches = new ClearMetricCaches(
    overrides.cache ?? new MetricCacheRedis(),
    relatedCaches,
  );
  const tx = overrides.tx ?? new SequelizeTransactionPort();
  const readRepo = overrides.readRepo ?? new MetricReadRepositorySequelize();

  return {
    createMetric: new CreateMetric(repo, settings, caches, tx),
    updateMetric: new UpdateMetric(repo, caches, tx),
    deleteMetric: new DeleteMetric(repo, caches),
    getMetricDetail: new GetMetricDetail(readRepo),
    listMetrics: new ListMetrics(readRepo),
    generateDummyMetrics: new GenerateDummyMetrics(repo, settings, caches, tx),
  };
};

/** What `buildMetricFeature` builds: the type a router and its controller are handed (ADR-0072). */
export type MetricFeature = ReturnType<typeof buildMetricFeature>;
