import { MetricCategory } from "../entities/MetricCategory.js";
import { ListQuery, ListResult } from "../types.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export interface MetricCategoryRepository {
  findById(
    userId: string,
    organizationId: string,
    id: string,
  ): Promise<MetricCategory | null>;

  /** Whether a category of the user's has the name, in any case; `exceptId` is the one renamed. */
  existsByName(
    userId: string,
    organizationId: string,
    name: string,
    exceptId?: string,
  ): Promise<boolean>;

  list(query: ListQuery): Promise<ListResult<MetricCategory>>;

  /** `tx`: a caller's transaction, for a batch that is stored whole or not at all. */
  create(
    userId: string,
    organizationId: string,
    data: { name: string; color?: string; icon?: string },
    tx?: PersistenceTransaction,
  ): Promise<MetricCategory>;

  update(
    userId: string,
    organizationId: string,
    id: string,
    patch: Partial<{ name: string; color: string; icon: string }>,
  ): Promise<MetricCategory>;

  delete(
    userId: string,
    organizationId: string,
    id: string,
    tx: PersistenceTransaction,
  ): Promise<void>;
}
