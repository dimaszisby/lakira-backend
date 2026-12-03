"use strict";

/**
 * #369 (Z40), ADR-0106. A metric's or a category's name is unique per user
 * within an organization, the scope every use case already checks. The
 * indexes of 2025-12-17 predate organizations and were keyed per user only,
 * so a member of two organizations could not reuse a name in the second.
 *
 * One transaction, not CONCURRENTLY: the new indexes are built before the old
 * ones are dropped, so no moment is left without uniqueness, and a failure
 * leaves the old indexes as they were. Both builds come before either drop:
 * a DROP INDEX locks its table against reads too until the commit, so the
 * drops go last, where that lock lasts only as long as the drops themselves.
 */
const TABLES = [
  {
    table: "metrics",
    oldIndex: "uq_metrics_user_name",
    newIndex: "uq_metrics_org_user_name",
  },
  {
    table: "metric_categories",
    oldIndex: "uq_metric_categories_user_name",
    newIndex: "uq_metric_categories_org_user_name",
  },
];

const OLD_KEY = `("user_id", LOWER("name"))`;
const NEW_KEY = `("organization_id", "user_id", LOWER("name"))`;

/**
 * Builds every index in `build`, then drops every index in `drop`.
 * @param {import('sequelize').QueryInterface} queryInterface
 * @param {import('sequelize').Transaction} transaction
 * @param {(entry: typeof TABLES[number]) => { build: string, key: string, drop: string }} pick
 */
async function swap(queryInterface, transaction, pick) {
  for (const entry of TABLES) {
    const { build, key } = pick(entry);
    console.log(`[DB PROCESS] Creating unique index ${build}...`);
    await queryInterface.sequelize.query(
      `CREATE UNIQUE INDEX "${build}" ON "${entry.table}" ${key} WHERE "deleted_at" IS NULL`,
      { transaction },
    );
  }
  for (const entry of TABLES) {
    const { drop } = pick(entry);
    console.log(`[DB PROCESS] Dropping index ${drop}...`);
    await queryInterface.sequelize.query(`DROP INDEX IF EXISTS "${drop}"`, {
      transaction,
    });
  }
}

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      // Data unique on (user_id, lower(name)) is unique on the wider key too,
      // so nothing needs checking first.
      await swap(queryInterface, transaction, ({ oldIndex, newIndex }) => ({
        build: newIndex,
        key: NEW_KEY,
        drop: oldIndex,
      }));
      console.log(
        "[DB PROCESS] Names are unique per user within an organization.",
      );
    });
  },

  down: async (queryInterface, Sequelize) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      for (const { table, oldIndex } of TABLES) {
        const [{ collisions }] = /** @type {Array<{ collisions: number }>} */ (
          await queryInterface.sequelize.query(
            `SELECT COUNT(*)::int AS collisions FROM (
               SELECT 1 FROM "${table}"
               WHERE "deleted_at" IS NULL
               GROUP BY "user_id", LOWER("name")
               HAVING COUNT(*) > 1
             ) AS groups`,
            { transaction, type: Sequelize.QueryTypes.SELECT },
          )
        );
        if (collisions > 0) {
          console.error(
            `[DB ERROR] ${collisions} user and name pair(s) in ${table} are used in more than one organization. ${oldIndex} cannot be restored until all but one of each is renamed or deleted.`,
          );
          throw new Error(
            `${oldIndex}: ${collisions} user and name pair(s) in ${table} span organizations; nothing was changed`,
          );
        }
      }
      await swap(queryInterface, transaction, ({ oldIndex, newIndex }) => ({
        build: oldIndex,
        key: OLD_KEY,
        drop: newIndex,
      }));
    });
  },
};
