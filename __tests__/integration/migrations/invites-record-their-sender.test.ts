import { createRequire } from "module";
import path from "path";
import { QueryTypes, type Transaction } from "sequelize";
import * as Sequelize from "sequelize";
import sequelize from "@/config/db.js";
import { models } from "@/infrastructure/db/models.js";
import {
  createUserRow,
  TEST_ORG_ID,
  truncateAllTables,
} from "../helpers/db-fixtures.js";

/**
 * ADR-0144. The migration runs here on the migrated test database, in a transaction that is
 * always rolled back: undone first, so that an invite from before it can be written.
 */
const ROOT = path.resolve(__dirname, "../../..");
const FILE = "src/migrations/20261226000002-invites-record-their-sender.cjs";

type Migration = Record<
  "up" | "down",
  (queryInterface: object, sequelize: typeof Sequelize) => Promise<void>
>;
const migration = createRequire(path.join(ROOT, "package.json"))(
  path.join(ROOT, FILE),
) as Migration;

type Row = {
  email: string;
  invited_by_user_id?: string | null;
  inviter_password_version?: number | null;
};

describe("the migration that records an invite's sender (ADR-0144)", () => {
  let transaction: Transaction;
  let senderId: string;

  /** The migration's own transaction becomes the test's, so nothing it does is kept. */
  const run = (direction: "up" | "down") => {
    const real = sequelize.getQueryInterface();
    return migration[direction](
      {
        sequelize: {
          transaction: (work: (t: Transaction) => Promise<void>) =>
            work(transaction),
        },
        addColumn: real.addColumn.bind(real),
        removeColumn: real.removeColumn.bind(real),
      },
      Sequelize,
    );
  };
  const insert = (email: string, hash: string) =>
    sequelize.query(
      `INSERT INTO organization_invites (organization_id, email, role, token_hash, expires_at)
       VALUES (:organizationId, :email, 'member', :hash, now() + interval '1 day')`,
      {
        replacements: {
          organizationId: TEST_ORG_ID,
          email,
          hash: hash.repeat(64),
        },
        transaction,
      },
    );
  const rows = () =>
    sequelize.query<Row>("SELECT * FROM organization_invites ORDER BY email", {
      type: QueryTypes.SELECT,
      transaction,
    });

  beforeEach(async () => {
    await truncateAllTables();
    senderId = (await createUserRow()).id;
    transaction = await sequelize.transaction();
  });
  afterEach(() => transaction.rollback());

  it("keeps an invite from before it, with no sender, and takes one from code that names none", async () => {
    await run("down");
    await insert("before@example.com", "a");

    await run("up");
    await insert("during@example.com", "b");

    expect(await rows()).toEqual(
      ["before@example.com", "during@example.com"].map((email) =>
        expect.objectContaining({
          email,
          invited_by_user_id: null,
          inviter_password_version: null,
        }),
      ),
    );
  });

  it("drops both columns when undone, keeps the invite, and runs again", async () => {
    await insert("kept@example.com", "a");

    await run("down");
    const [undone] = await rows();
    expect(undone!.email).toBe("kept@example.com");
    expect(undone).not.toHaveProperty("invited_by_user_id");
    expect(undone).not.toHaveProperty("inviter_password_version");

    await run("up");
    expect(await rows()).toHaveLength(1);
  });

  it("keeps the invite of a user whose row is deleted, without its sender", async () => {
    await models.OrganizationInvite.create(
      {
        organizationId: TEST_ORG_ID,
        email: "orphan@example.com",
        role: "member",
        tokenHash: "a".repeat(64),
        expiresAt: new Date(Date.now() + 60_000),
        invitedByUserId: senderId,
        inviterPasswordVersion: 0,
      },
      { transaction },
    );

    await sequelize.query("DELETE FROM users WHERE id = :senderId", {
      replacements: { senderId },
      transaction,
    });

    expect((await rows())[0]).toMatchObject({
      email: "orphan@example.com",
      invited_by_user_id: null,
    });
  });
});
