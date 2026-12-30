import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { models } from "@/infrastructure/db/models.js";
import { reloadRow } from "@/shared/infrastructure/persistence/reload-row.js";
import { type FindOptions, Op, Sequelize, Transaction } from "sequelize";
import {
  CreateMetricDTO,
  MetricRepository,
} from "../../../domain/repositories/MetricRepository.js";
import { Metric } from "../../../domain/entities/Metric.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { MetricRow, toDomain } from "../mappers/MetricMapper.js";

export class MetricRepositorySequelize implements MetricRepository {
  /**
   * Case-insensitive, as `uq_metrics_org_user_name` is (ADR-0106), and lowered by Postgres on
   * both sides: JavaScript differs from it on some letters, so a name it had was missed here
   * and met the index instead (#437 J46).
   */
  async existsByName(
    userId: string,
    organizationId: string,
    name: string,
    exceptId?: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean> {
    const count = await models.Metric.count({
      where: {
        userId,
        organizationId,
        ...(exceptId && { id: { [Op.ne]: exceptId } }),
        [Op.and]: Sequelize.where(
          Sequelize.fn("lower", Sequelize.col("name")),
          Sequelize.fn("lower", name.trim()),
        ),
      },
      transaction: tx as Transaction | undefined,
    });
    return count > 0;
  }

  async lockCategory(
    userId: string,
    organizationId: string,
    categoryId: string,
    tx: PersistenceTransaction,
  ): Promise<boolean> {
    const category = await models.MetricCategory.findOne({
      where: { userId, organizationId, id: categoryId },
      attributes: ["id"],
      transaction: tx as Transaction,
      // Holds off the delete, an update of the row, which the key share of a foreign key does
      // not; two metrics may still go into the category at once.
      lock: Transaction.LOCK.SHARE,
    });
    return category !== null;
  }

  // Cross-org: intentionally unscoped — allows referencing public metrics from any org for cloning.
  async originalMetricExists(
    userId: string,
    metricId: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean> {
    const count = await models.Metric.count({
      where: {
        id: metricId,
        [Op.or]: [{ isPublic: true }, { userId }],
      },
      transaction: tx as Transaction | undefined,
    });
    return count > 0;
  }

  async create(
    data: CreateMetricDTO,
    tx: PersistenceTransaction,
  ): Promise<Metric> {
    const transaction = tx as Transaction;
    const created = await models.Metric.create(
      {
        userId: data.userId,
        organizationId: data.organizationId,
        categoryId: data.categoryId ?? null,
        originalMetricId: data.originalMetricId ?? null,
        name: data.name,
        description: data.description ?? null,
        defaultUnit: data.defaultUnit,
        isPublic: data.isPublic,
      },
      { transaction },
    );

    await created.reload({ transaction });

    const row: MetricRow = {
      id: created.id,
      userId: created.userId,
      categoryId: created.categoryId,
      originalMetricId: created.originalMetricId,
      name: created.name,
      description: created.description,
      defaultUnit: created.defaultUnit,
      isPublic: created.isPublic,
      createdAt: created.createdAt!,
      updatedAt: created.updatedAt!,
      deletedAt: created.deletedAt ?? null,
    };

    return toDomain(row);
  }

  async findOwnedById(
    userId: string,
    organizationId: string,
    metricId: string,
  ): Promise<Metric> {
    return this.findOwned(userId, organizationId, metricId);
  }

  async findOwnedByIdForUpdate(
    userId: string,
    organizationId: string,
    metricId: string,
    tx: PersistenceTransaction,
  ): Promise<Metric> {
    return this.findOwned(userId, organizationId, metricId, {
      transaction: tx as Transaction,
      // Enough to hold off every write of the row; a new log, which takes a key share of its
      // metric, need not wait for it.
      lock: Transaction.LOCK.NO_KEY_UPDATE,
    });
  }

  private async findOwned(
    userId: string,
    organizationId: string,
    metricId: string,
    options: Pick<FindOptions, "transaction" | "lock"> = {},
  ): Promise<Metric> {
    const metric = await models.Metric.findOne({
      ...options,
      where: { id: metricId, userId, organizationId },
    });
    if (!metric) {
      throw new NotFoundError("Metric not found");
    }

    const row: MetricRow = {
      id: metric.id,
      userId: metric.userId,
      categoryId: metric.categoryId,
      originalMetricId: metric.originalMetricId,
      name: metric.name,
      description: metric.description,
      defaultUnit: metric.defaultUnit,
      isPublic: metric.isPublic,
      createdAt: metric.createdAt!,
      updatedAt: metric.updatedAt!,
      deletedAt: metric.deletedAt ?? null,
    };

    return toDomain(row);
  }

  async save(
    organizationId: string,
    metric: Metric,
    tx: PersistenceTransaction,
  ): Promise<Metric> {
    const transaction = tx as Transaction;
    const instance = await models.Metric.findOne({
      where: { id: metric.id, userId: metric.userId, organizationId },
      transaction,
    });
    if (!instance) throw new NotFoundError("Metric not found");

    const snapshot = metric.snapshot();
    await instance.update(
      {
        name: snapshot.name,
        description: snapshot.description,
        defaultUnit: snapshot.defaultUnit,
        categoryId: snapshot.categoryId,
        originalMetricId: snapshot.originalMetricId ?? null,
        isPublic: snapshot.isPublic,
      },
      { transaction },
    );
    await reloadRow(instance, "Metric not found", transaction);

    return toDomain({
      id: instance.id,
      userId: instance.userId,
      categoryId: instance.categoryId,
      originalMetricId: instance.originalMetricId,
      name: instance.name,
      description: instance.description,
      defaultUnit: instance.defaultUnit,
      isPublic: instance.isPublic,
      createdAt: instance.createdAt!,
      updatedAt: instance.updatedAt!,
      deletedAt: instance.deletedAt ?? null,
    });
  }

  async delete(organizationId: string, metric: Metric): Promise<void> {
    const instance = await models.Metric.findOne({
      where: { id: metric.id, userId: metric.userId, organizationId },
    });
    if (!instance) throw new NotFoundError("Metric not found");
    await instance.destroy();
  }
}
