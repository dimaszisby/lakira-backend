import type { MetricLogDomain } from "@/types/domain/metric-log.domain.js";

/** A log as the model holds it, or as a raw query returns it. */
export type MetricLogReadRow = Omit<
  MetricLogDomain,
  "loggedAt" | "createdAt" | "updatedAt"
> & {
  loggedAt: Date | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
};

export const toDomainMetricLog = (log: MetricLogReadRow): MetricLogDomain => ({
  id: log.id,
  metricId: log.metricId,
  type: log.type,
  logValue: log.logValue,
  loggedAt: new Date(log.loggedAt),
  createdAt: new Date(log.createdAt!),
  updatedAt: new Date(log.updatedAt!),
});
