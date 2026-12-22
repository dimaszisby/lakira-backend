"use strict";

/**
 * ADR-0125. A pending email change carries the version of the password it was asked for
 * with, and its confirmation refuses one that is not the user's, as a refresh does
 * (ADR-0109).
 *
 * Rows from before this migration take 0, the version of a user who never changed their
 * password, whose link still works. Any other user asks for the change again.
 *
 * down drops the column. Code from before this migration never reads it.
 */

const TABLE = "email_change_tokens";
const COLUMN = "password_version";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface, Sequelize) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log(`[DB PROCESS] Adding ${TABLE}.${COLUMN}...`);
      await queryInterface.addColumn(
        TABLE,
        COLUMN,
        { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        { transaction },
      );
      console.log(`[DB PROCESS] ${TABLE}.${COLUMN} added.`);
    });
  },

  down: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log(`[DB PROCESS] Dropping ${TABLE}.${COLUMN}...`);
      await queryInterface.removeColumn(TABLE, COLUMN, { transaction });
      console.log(`[DB PROCESS] ${TABLE}.${COLUMN} dropped.`);
    });
  },
};
