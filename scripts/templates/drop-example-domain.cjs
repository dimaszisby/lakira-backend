"use strict";

/**
 * Drops the example domain's tables, for a fork that replaces it (#460, ADR-0128).
 *
 * This is a template: it runs only once scripts/remove-example-domain.mjs has copied it
 * into a fork's src/migrations/ (docs/tutorials/fork-and-rebrand.md § 4). The migrations that create and
 * alter these tables stay, because some of them change the base's tables too.
 *
 * It deletes every metric, category, setting and log in the database.
 */

// Tables that point at another come before it. No CASCADE: a fork's own table that
// still points at one of these fails the migration, and the transaction undoes it.
const TABLES = [
  "metric_logs",
  "metric_settings",
  "metrics",
  "metric_categories",
];

const ENUMS = ["enum_metric_logs_type", "enum_metric_settings_goal_type"];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of TABLES) {
        console.log(`[DB PROCESS] Dropping table ${table}...`);
        await queryInterface.sequelize.query(`DROP TABLE "${table}";`, {
          transaction,
        });
      }
      for (const enumName of ENUMS) {
        console.log(`[DB PROCESS] Dropping enum type ${enumName}...`);
        await queryInterface.sequelize.query(`DROP TYPE "${enumName}";`, {
          transaction,
        });
      }
      console.log("[DB PROCESS] The example domain's tables are gone.");
    });
  },

  down: async () => {
    throw new Error(
      "The example domain's data was deleted, so this cannot be undone. Restore a backup taken before it ran.",
    );
  },
};
