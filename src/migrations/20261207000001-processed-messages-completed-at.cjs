"use strict";

/**
 * Issue #310, #378 (ADR-0108).
 *
 * A job commits its record as pending, sends holding no connection, then marks it
 * complete. completed_at is null while the send is in flight. It defaults to NOW(), so
 * an insert that names no state is complete, as every record was before: the dummy-logs
 * job, and code from before this migration if it is rolled back.
 *
 * Existing rows are not rewritten. NOW() is stable, so PostgreSQL stores it as the
 * column's default for every existing row without touching the table, and each reads
 * complete. An UPDATE here would rewrite a table nothing prunes while holding the lock
 * addColumn takes, and every job's dedup insert would wait on it (review M2).
 *
 * down drops the column. A record pending at that moment becomes a plain record, which
 * reads as done, as every record did before.
 */

const TABLE = "processed_messages";
const COLUMN = "completed_at";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface, Sequelize) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log("[DB PROCESS] Adding processed_messages.completed_at...");

      await queryInterface.addColumn(
        TABLE,
        COLUMN,
        {
          type: Sequelize.DATE,
          allowNull: true,
          defaultValue: Sequelize.literal("NOW()"),
        },
        { transaction },
      );

      console.log("[DB PROCESS] processed_messages.completed_at added.");
    });
  },

  down: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log("[DB PROCESS] Dropping processed_messages.completed_at...");
      await queryInterface.removeColumn(TABLE, COLUMN, { transaction });
      console.log("[DB PROCESS] processed_messages.completed_at dropped.");
    });
  },
};
