import { createRequire } from "module";
import path from "path";
import type { Transaction } from "sequelize";
import sequelize from "@/config/db.js";
import { models } from "@/infrastructure/db/models.js";
import {
  createMetricCategoryRow,
  createMetricRow,
  createUserRow,
  truncateAllTables,
} from "../helpers/db-fixtures.js";

/**
 * ADR-0158. The migration runs here on the migrated test database, in a transaction that is
 * always rolled back.
 */
const ROOT = path.resolve(__dirname, "../../..");
const FILE =
  "src/migrations/20261230000001-clear-deleted-categories-from-metrics.cjs";

type QueryInterfaceLike = {
  sequelize: {
    transaction: <T>(run: (t: Transaction) => Promise<T>) => Promise<T>;
    query: typeof sequelize.query;
  };
};

describe("the migration that empties deleted categories (ADR-0158)", () => {
  it("empties them on every metric, and touches no other", async () => {
    const migration = createRequire(path.join(ROOT, "package.json"))(
      path.join(ROOT, FILE),
    ) as Record<
      "up" | "down",
      (queryInterface: QueryInterfaceLike) => Promise<void>
    >;
    await truncateAllTables();
    const { id: userId } = await createUserRow();
    const gone = await createMetricCategoryRow(userId);
    const live = await createMetricCategoryRow(userId);
    const inGone = await createMetricRow({ userId, categoryId: gone.id });
    const alsoDeleted = await createMetricRow({ userId, categoryId: gone.id });
    const inLive = await createMetricRow({ userId, categoryId: live.id });
    const inNone = await createMetricRow({ userId });
    await alsoDeleted.destroy();
    await gone.destroy();

    const transaction = await sequelize.transaction();
    try {
      const run = (direction: "up" | "down") =>
        migration[direction]({
          sequelize: {
            transaction: (work) => work(transaction),
            query: sequelize.query.bind(sequelize),
          },
        });
      const categoryOf = async ({ id }: { id: string }) =>
        (await models.Metric.findByPk(id, { paranoid: false, transaction }))!
          .categoryId;
      const updatedAt = inGone.updatedAt;
      expect(await categoryOf(inGone)).toBe(gone.id);

      for (const direction of ["up", "down", "up"] as const) {
        await run(direction);
        expect(await categoryOf(inGone)).toBeNull();
        expect(await categoryOf(alsoDeleted)).toBeNull();
        expect(await categoryOf(inLive)).toBe(live.id);
        expect(await categoryOf(inNone)).toBeNull();
      }
      await inGone.reload({ transaction });
      expect(inGone.updatedAt).toEqual(updatedAt);
    } finally {
      await transaction.rollback();
    }
  });
});
