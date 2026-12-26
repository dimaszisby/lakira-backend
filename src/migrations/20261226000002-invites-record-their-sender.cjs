"use strict";

/**
 * ADR-0144. An invite records who sent it and the version of the password their session
 * was opened with, and accepting it checks both.
 *
 * Both are null on a row from before this migration, and on one that code from before it
 * writes during a deploy. Such an invite cannot be accepted: its sender invites again,
 * which replaces it (ADR-0093).
 *
 * down drops both columns. Code from before this migration never reads them.
 */

const TABLE = "organization_invites";
const SENDER = "invited_by_user_id";
const VERSION = "inviter_password_version";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: async (queryInterface, Sequelize) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log(`[DB PROCESS] Adding ${TABLE}.${SENDER} and ${VERSION}...`);
      await queryInterface.addColumn(
        TABLE,
        SENDER,
        {
          type: Sequelize.UUID,
          allowNull: true,
          references: { model: "users", key: "id" },
          onUpdate: "CASCADE",
          onDelete: "SET NULL",
        },
        { transaction },
      );
      await queryInterface.addColumn(
        TABLE,
        VERSION,
        { type: Sequelize.INTEGER, allowNull: true },
        { transaction },
      );
      console.log(`[DB PROCESS] ${TABLE}.${SENDER} and ${VERSION} added.`);
    });
  },

  down: async (queryInterface) => {
    return queryInterface.sequelize.transaction(async (transaction) => {
      console.log(`[DB PROCESS] Dropping ${TABLE}.${SENDER} and ${VERSION}...`);
      await queryInterface.removeColumn(TABLE, VERSION, { transaction });
      await queryInterface.removeColumn(TABLE, SENDER, { transaction });
      console.log(`[DB PROCESS] ${TABLE}.${SENDER} and ${VERSION} dropped.`);
    });
  },
};
