import { MetricLogRepositorySequelize } from "./infrastructure/persistence/repositories/MetricLogRepositorySequelize.js";
import { MetricLogCacheRedis } from "./infrastructure/cache/MetricLogCacheRedis.js";
import { CreateMetricLog } from "./application/use-cases/CreateMetricLog.js";
import { GetMetricLog } from "./application/queries/GetMetricLog.js";
import { UpdateMetricLog } from "./application/use-cases/UpdateMetricLog.js";
import { DeleteMetricLog } from "./application/use-cases/DeleteMetricLog.js";
import { GetMetricLogStats } from "./application/queries/GetMetricLogStats.js";
import { GenerateDummyMetricLogs } from "./application/use-cases/GenerateDummyMetricLogs.js";
import { GenerateDummyMetricLogsHandler } from "./application/use-cases/GenerateDummyMetricLogsHandler.js";
import { MetricLogQueryRepositorySequelize } from "./infrastructure/persistence/repositories/MetricLogQueryRepositorySequelize.js";
import { MetricLogStatsRepositorySequelize } from "./infrastructure/persistence/repositories/MetricLogStatsRepositorySequelize.js";
import { ListMetricLogs } from "./application/queries/ListMetricLogs.js";
import type { VisualizationInvalidationPort } from "@/shared/application/ports/VisualizationInvalidationPort.js";
import { NoopVisualizationInvalidation } from "@/shared/application/ports/VisualizationInvalidationPort.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import { NoopMessageQueue } from "@/shared/infrastructure/queue/NoopMessageQueue.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import { SequelizeMessageIdempotency } from "@/shared/infrastructure/queue/SequelizeMessageIdempotency.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import type { MetricAccessPort } from "./application/ports/MetricAccessPort.js";
import type { MetricCacheInvalidationPort } from "./application/ports/MetricCacheInvalidationPort.js";
import type { MetricLogStatsPort } from "./application/ports/MetricLogStatsPort.js";

/** What src/composition/ supplies: other features' adapters (metric-access-wiring D-01, D-03). */
export type MetricLogFeatureDeps = {
  metricAccess: MetricAccessPort;
  // A log write clears the metric's cached list and entry (#251).
  metricCache: MetricCacheInvalidationPort;
};

export type MetricLogFeatureOverrides = {
  visualizationInvalidator?: VisualizationInvalidationPort;
  messageQueue?: MessageQueuePort;
  statsRepo?: MetricLogStatsPort;
  idempotency?: MessageIdempotencyPort;
  tx?: TransactionPort;
};

export const buildMetricLogFeature = (
  { metricAccess: access, metricCache }: MetricLogFeatureDeps,
  overrides: MetricLogFeatureOverrides = {},
) => {
  const repo = new MetricLogRepositorySequelize();
  const visualizationInvalidator =
    overrides.visualizationInvalidator ?? new NoopVisualizationInvalidation();
  const cache = new MetricLogCacheRedis(visualizationInvalidator, metricCache);
  const queue = overrides.messageQueue ?? new NoopMessageQueue();
  const queryRepo = new MetricLogQueryRepositorySequelize();
  const statsRepo =
    overrides.statsRepo ?? new MetricLogStatsRepositorySequelize();
  const idempotency =
    overrides.idempotency ?? new SequelizeMessageIdempotency();
  const tx = overrides.tx ?? new SequelizeTransactionPort();

  return {
    createLog: new CreateMetricLog(repo, access, cache),
    getLog: new GetMetricLog(repo),
    updateLog: new UpdateMetricLog(repo, cache, tx),
    deleteLog: new DeleteMetricLog(repo, cache),
    getStats: new GetMetricLogStats(access, statsRepo),
    generateDummyLogs: new GenerateDummyMetricLogs(
      access,
      cache,
      queue,
      repo,
      tx,
    ),
    listLogs: new ListMetricLogs(queryRepo),
    // The queue side of generateDummyLogs. Built here, from the same cache and
    // repository, so the worker cannot wire it differently (ADR-0056).
    dummyLogsHandler: new GenerateDummyMetricLogsHandler(
      access,
      cache,
      idempotency,
      repo,
    ),
  };
};

/** What `buildMetricLogFeature` builds: the type a router and its controller are handed (ADR-0072). */
export type MetricLogFeature = ReturnType<typeof buildMetricLogFeature>;
