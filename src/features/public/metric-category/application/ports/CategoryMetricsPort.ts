import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

/**
 * The metrics of a category, which are the metric feature's to write (ADR-0115). A category's
 * delete is a soft one, so the foreign key's `SET NULL` never runs and the feature does it
 * (ADR-0158). The metric feature's `CategoryMetricsSequelize` satisfies it, wired in
 * `src/composition/` (ADR-0023).
 */
export interface CategoryMetricsPort {
  /** Leaves every metric of the category without one, deleted metrics included. */
  leaveCategory(
    owner: { userId: string; organizationId: string },
    categoryId: string,
    tx: PersistenceTransaction,
  ): Promise<void>;
}
