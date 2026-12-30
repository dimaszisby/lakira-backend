import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { type FindOptions, Op, Transaction } from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import {
  CreateMetricLogDTO,
  MetricLogRepository,
} from "../../../domain/repositories/MetricLogRepository.js";
import { MetricLog } from "../../../domain/entities/MetricLog.js";
import { MetricLogRow, toDomain } from "../mappers/MetricLogMapper.js";
import type { MetricLog as MetricLogModel } from "../models/metric-log.sequelize.js";

function toRow(model: MetricLogModel): MetricLogRow {
  return {
    id: model.id,
    metricId: model.metricId,
    logValue: model.logValue,
    type: model.type as "manual" | "automatic",
    loggedAt: model.loggedAt!,
    createdAt: model.createdAt!,
    updatedAt: model.updatedAt!,
  };
}

export class MetricLogRepositorySequelize implements MetricLogRepository {
  async existsAtTimestamp(
    organizationId: string,
    metricId: string,
    loggedAt: Date,
    excludeLogId?: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean> {
    const where: {
      organizationId: string;
      metricId: string;
      loggedAt: Date;
      id?: Record<typeof Op.ne, string>;
    } = { organizationId, metricId, loggedAt };
    if (excludeLogId) {
      where.id = { [Op.ne]: excludeLogId };
    }

    const count = await models.MetricLog.count({
      where,
      transaction: tx as Transaction | undefined,
    });
    return count > 0;
  }

  async create(
    data: CreateMetricLogDTO,
    tx?: PersistenceTransaction,
  ): Promise<MetricLog> {
    const transaction = tx as Transaction | undefined;
    const created = await models.MetricLog.create(
      {
        metricId: data.metricId,
        organizationId: data.organizationId,
        logValue: data.logValue,
        type: data.type,
        loggedAt: data.loggedAt,
      },
      { transaction },
    );

    await created.reload({ transaction });
    return toDomain(toRow(created));
  }

  async findById(
    userId: string,
    organizationId: string,
    logId: string,
  ): Promise<MetricLog | null> {
    return this.findOwned(userId, organizationId, logId);
  }

  async findByIdForUpdate(
    userId: string,
    organizationId: string,
    logId: string,
    tx: PersistenceTransaction,
  ): Promise<MetricLog | null> {
    return this.findOwned(userId, organizationId, logId, {
      transaction: tx as Transaction,
      // The log's row alone, not its metric's.
      lock: { level: Transaction.LOCK.NO_KEY_UPDATE, of: models.MetricLog },
    });
  }

  private async findOwned(
    userId: string,
    organizationId: string,
    logId: string,
    options: Pick<FindOptions, "transaction" | "lock"> = {},
  ): Promise<MetricLog | null> {
    const log = await models.MetricLog.findOne({
      ...options,
      where: { id: logId, organizationId },
      include: [
        {
          model: models.Metric,
          as: "metric",
          attributes: ["userId"],
          required: true,
          where: { userId, organizationId },
        },
      ],
    });

    if (!log) return null;
    return toDomain(toRow(log));
  }

  async save(
    organizationId: string,
    log: MetricLog,
    tx: PersistenceTransaction,
  ): Promise<MetricLog> {
    const [affectedCount, rows] = await models.MetricLog.update(
      { logValue: log.logValue, type: log.type, loggedAt: log.loggedAt },
      {
        where: { id: log.id, organizationId },
        returning: true,
        transaction: tx as Transaction,
      },
    );
    if (affectedCount === 0) throw new NotFoundError("Log not found");
    return toDomain(toRow(rows[0]));
  }

  async delete(organizationId: string, log: MetricLog): Promise<void> {
    await models.MetricLog.destroy({
      where: { id: log.id, organizationId },
    });
  }
}
