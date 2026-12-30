import { MetricLog } from "../entities/MetricLog.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export type CreateMetricLogDTO = {
  metricId: string;
  organizationId: string;
  logValue: number;
  type: "manual" | "automatic";
  loggedAt: Date;
};

export interface MetricLogRepository {
  existsAtTimestamp(
    organizationId: string,
    metricId: string,
    loggedAt: Date,
    excludeLogId?: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean>;
  create(
    data: CreateMetricLogDTO,
    tx?: PersistenceTransaction,
  ): Promise<MetricLog>;
  findById(
    userId: string,
    organizationId: string,
    logId: string,
  ): Promise<MetricLog | null>;
  /** As `findById`, and no other edit of the row starts until `tx` ends (ADR-0157). */
  findByIdForUpdate(
    userId: string,
    organizationId: string,
    logId: string,
    tx: PersistenceTransaction,
  ): Promise<MetricLog | null>;
  /** Writes every field, so the log was read by `findByIdForUpdate` in the same `tx`. */
  save(
    organizationId: string,
    log: MetricLog,
    tx: PersistenceTransaction,
  ): Promise<MetricLog>;
  delete(organizationId: string, log: MetricLog): Promise<void>;
}
