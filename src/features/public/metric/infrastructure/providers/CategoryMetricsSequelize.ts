import type { Transaction } from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

/** What a category's delete does to its metrics (ADR-0158): metric-category's port. */
export class CategoryMetricsSequelize {
  async leaveCategory(
    { userId, organizationId }: { userId: string; organizationId: string },
    categoryId: string,
    tx: PersistenceTransaction,
  ): Promise<void> {
    await models.Metric.update(
      { categoryId: null },
      {
        where: { userId, organizationId, categoryId },
        // A deleted metric too, as the foreign key would.
        paranoid: false,
        // The user edited none of them, so a list sorted by date keeps its order.
        silent: true,
        transaction: tx as Transaction,
      },
    );
  }
}
