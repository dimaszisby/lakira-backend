import { randomUUID } from "crypto";
import type { MetricAccessPort } from "../ports/MetricAccessPort.js";
import type { MetricLogRepository } from "../../domain/repositories/MetricLogRepository.js";
import { CachePort } from "../ports/CachePort.js";
import { createDummyLogs } from "../create-dummy-logs.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import {
  EXCHANGES,
  ROUTING_KEYS,
} from "@/shared/application/messaging/job-routes.js";

type Input = {
  userId: string;
  organizationId: string;
  metricId: string;
  count: number;
};

type Output = {
  jobId: string;
};

/**
 * The most dummy logs one request or one queued job may write. The HTTP schema caps the
 * request with it and the queue handler the job, so the two cannot drift
 * (queue-design-hardening D-03).
 */
export const MAX_DUMMY_METRIC_LOGS = 1000;

export class GenerateDummyMetricLogs {
  constructor(
    private access: MetricAccessPort,
    private cache: CachePort,
    private queue: MessageQueuePort,
    private repo: MetricLogRepository,
    private tx: TransactionPort,
  ) {}

  async execute({
    userId,
    organizationId,
    metricId,
    count,
  }: Input): Promise<Output> {
    await this.access.ensureMetricOwnership(userId, organizationId, metricId);

    const jobId = randomUUID();

    if (this.queue.isEnabled()) {
      await this.queue.publish(
        EXCHANGES.JOBS,
        { jobId, userId, organizationId, metricId, count },
        {
          routingKey: ROUTING_KEYS.METRIC_LOG_GENERATE_DUMMY,
          messageId: jobId,
        },
      );
      return { jobId };
    }

    // Sync fallback when queue is disabled (development / tests)
    await this.tx.runInTransaction((tx) =>
      createDummyLogs(this.repo, { metricId, organizationId, count }, tx),
    );

    if (this.cache.isEnabled()) {
      await this.cache.invalidate(userId, organizationId, metricId);
    }

    return { jobId };
  }
}
