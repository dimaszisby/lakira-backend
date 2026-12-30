"use strict";

/**
 * ADR-0158. A category's delete is a soft one, so the foreign key's SET NULL never ran and its
 * metrics kept the id. The app empties it on a delete from now on; this does the same for the
 * categories deleted before. As there, updated_at stays: the user edited no metric.
 *
 * down does nothing. Which category a metric was in is not kept, and older code reads a metric
 * without one.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log("[DB PROCESS] Emptying deleted categories on metrics...");
      await queryInterface.sequelize.query(
        `UPDATE "metrics" m
            SET "category_id" = NULL
           FROM "metric_categories" c
          WHERE c."id" = m."category_id"
            AND c."deleted_at" IS NOT NULL`,
        { transaction },
      );
      console.log("[DB PROCESS] Deleted categories emptied on metrics.");
    });
  },

  down: async () => {
    console.log("[DB PROCESS] Nothing to undo: the old categories are gone.");
  },
};
