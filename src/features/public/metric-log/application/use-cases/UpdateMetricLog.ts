import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import { parseIsoDate } from "@/utils/date-io.js";
import { MetricLogRepository } from "../../domain/repositories/MetricLogRepository.js";
import { MetricLog } from "../../domain/entities/MetricLog.js";
import { CachePort } from "../ports/CachePort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

type Input = {
  userId: string;
  organizationId: string;
  logId: string;
  updates: Partial<{
    /** Changes nothing: it may only name the log's own metric (ADR-0138). */
    metricId: string;
    logValue: number;
    type: "manual" | "automatic";
    loggedAt: string | Date;
  }>;
};

export class UpdateMetricLog {
  constructor(
    private repo: MetricLogRepository,
    private cache: CachePort,
    private transactions: TransactionPort,
  ) {}

  async execute({
    userId,
    organizationId,
    logId,
    updates,
  }: Input): Promise<MetricLog> {
    const saved = await this.transactions.runInTransaction(async (tx) => {
      const log = await this.repo.findByIdForUpdate(
        userId,
        organizationId,
        logId,
        tx,
      );
      if (!log) throw new NotFoundError("Log not found");
      // A UUID means the same in either case, and the stored one is lower case.
      if (
        updates.metricId !== undefined &&
        updates.metricId.toLowerCase() !== log.metricId.toLowerCase()
      ) {
        throw new ValidationError(
          "metricId must be the metric this log belongs to.",
        );
      }

      if (typeof updates.logValue !== "undefined") {
        log.setLogValue(updates.logValue);
      }
      if (typeof updates.type !== "undefined") {
        log.setType(updates.type);
      }
      if (typeof updates.loggedAt !== "undefined") {
        const timestamp =
          updates.loggedAt instanceof Date
            ? updates.loggedAt
            : parseIsoDate(updates.loggedAt);
        if (Number.isNaN(timestamp.getTime())) {
          throw new ValidationError("loggedAt is invalid");
        }
        if (
          await this.repo.existsAtTimestamp(
            organizationId,
            log.metricId,
            timestamp,
            log.id,
            tx,
          )
        ) {
          throw new ConflictError(
            "A log entry already exists for this timestamp for this metric",
          );
        }
        log.setLoggedAt(timestamp);
      }

      return this.repo.save(organizationId, log, tx);
    });
    if (this.cache.isEnabled()) {
      await this.cache.invalidate(
        userId,
        organizationId,
        saved.metricId,
        saved.id,
      );
    }
    return saved;
  }
}
