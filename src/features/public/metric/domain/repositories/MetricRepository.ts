import { Metric } from "../entities/Metric.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export type CreateMetricDTO = {
  userId: string;
  organizationId: string;
  categoryId?: string | null;
  originalMetricId?: string | null;
  name: string;
  description?: string | null;
  defaultUnit: string;
  isPublic: boolean;
};

export interface MetricRepository {
  /** Whether a metric of the user's has the name, in any case; `exceptId` is the one renamed. */
  existsByName(
    userId: string,
    organizationId: string,
    name: string,
    exceptId?: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean>;
  /**
   * Whether the user has the category. One that is there can't be deleted until `tx` ends, so a
   * metric is never put into one that is going (ADR-0158). Called before a metric's row is
   * locked: the delete takes the two in that order.
   */
  lockCategory(
    userId: string,
    organizationId: string,
    categoryId: string,
    tx: PersistenceTransaction,
  ): Promise<boolean>;
  /** Whether the metric is the user's own, which another's public one is not (ADR-0160). */
  ownsMetric(
    userId: string,
    organizationId: string,
    metricId: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean>;
  create(data: CreateMetricDTO, tx: PersistenceTransaction): Promise<Metric>;
  findOwnedById(
    userId: string,
    organizationId: string,
    metricId: string,
  ): Promise<Metric>;
  /** As `findOwnedById`, and no other edit of the row starts until `tx` ends (ADR-0157). */
  findOwnedByIdForUpdate(
    userId: string,
    organizationId: string,
    metricId: string,
    tx: PersistenceTransaction,
  ): Promise<Metric>;
  /** Writes every field, so the metric was read by `findOwnedByIdForUpdate` in the same `tx`. */
  save(
    organizationId: string,
    metric: Metric,
    tx: PersistenceTransaction,
  ): Promise<Metric>;
  delete(organizationId: string, metric: Metric): Promise<void>;
}
