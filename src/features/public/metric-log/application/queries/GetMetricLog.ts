import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { MetricLogRepository } from "../../domain/repositories/MetricLogRepository.js";
import { MetricLog } from "../../domain/entities/MetricLog.js";

type Input = {
  userId: string;
  organizationId: string;
  logId: string;
  /** The metric the caller names; another metric's log is not found (#424 K43). */
  metricId: string;
};

export class GetMetricLog {
  constructor(private repo: MetricLogRepository) {}

  async execute({
    userId,
    organizationId,
    logId,
    metricId,
  }: Input): Promise<MetricLog> {
    const log = await this.repo.findById(userId, organizationId, logId);
    if (!log) throw new NotFoundError("Log not found");
    if (log.metricId !== metricId) {
      throw new NotFoundError("Log not found for the specified metric");
    }
    return log;
  }
}
