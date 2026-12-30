import fs from "fs";
import { createRequire } from "module";
import path from "path";
import { QueryTypes, type Transaction } from "sequelize";
import sequelize from "@/config/db.js";

/**
 * #460 (G24), ADR-0128. The migration a fork copies into src/migrations/ to drop
 * the example domain. It runs here on the migrated test database, the state every
 * migration leaves behind, in a transaction that is always rolled back.
 *
 * Fork note: delete this file with the example domain.
 */
const ROOT = path.resolve(__dirname, "../../..");
const TEMPLATE = "scripts/templates/drop-example-domain.cjs";
const COMMAND = "scripts/remove-example-domain.mjs";
const EXAMPLE_TABLES = [
  "metric_categories",
  "metric_logs",
  "metric_settings",
  "metrics",
];

type QueryInterfaceLike = {
  sequelize: {
    transaction: <T>(run: (t: Transaction) => Promise<T>) => Promise<T>;
    query: typeof sequelize.query;
  };
};
type Migration = {
  up: (queryInterface: QueryInterfaceLike) => Promise<void>;
  down: (queryInterface: QueryInterfaceLike) => Promise<void>;
};

const loadMigration = () =>
  createRequire(path.join(ROOT, "package.json"))(
    path.join(ROOT, TEMPLATE),
  ) as Migration;

/** The migration's own transaction becomes the test's, so nothing it does is kept. */
const within = (transaction: Transaction): QueryInterfaceLike => ({
  sequelize: {
    transaction: (run) => run(transaction),
    query: sequelize.query.bind(sequelize),
  },
});

const names = async (sql: string, transaction: Transaction) =>
  (
    await sequelize.query<{ name: string }>(sql, {
      type: QueryTypes.SELECT,
      transaction,
    })
  ).map(({ name }) => name);

const tables = (transaction: Transaction) =>
  names(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
    transaction,
  );

const enums = (transaction: Transaction) =>
  names(
    `SELECT t.typname AS name FROM pg_type t
     JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE t.typtype = 'e' AND n.nspname = 'public' ORDER BY 1`,
    transaction,
  );

describe("the migration that drops the example domain (#460, ADR-0128)", () => {
  let transaction: Transaction;

  beforeEach(async () => {
    transaction = await sequelize.transaction();
  });

  afterEach(async () => {
    await transaction.rollback();
  });

  it("drops the example's tables and types, and no other", async () => {
    const tablesBefore = await tables(transaction);
    const enumsBefore = await enums(transaction);
    expect(tablesBefore).toEqual(expect.arrayContaining(EXAMPLE_TABLES));

    await loadMigration().up(within(transaction));

    expect(await tables(transaction)).toEqual(
      tablesBefore.filter((name) => !EXAMPLE_TABLES.includes(name)),
    );
    expect(await enums(transaction)).toEqual(
      enumsBefore.filter((name) => !name.startsWith("enum_metric")),
    );
  });

  it("fails while another table still points at the example's", async () => {
    await sequelize.query(
      'CREATE TABLE "fork_goals" ("metric_id" uuid REFERENCES "metrics" ("id"))',
      { transaction },
    );

    await expect(loadMigration().up(within(transaction))).rejects.toThrow(
      /other objects depend on/,
    );
  });

  it("refuses to be undone, since the data is gone", async () => {
    await expect(loadMigration().down(within(transaction))).rejects.toThrow(
      /backup/,
    );
  });

  it("is added by the command the fork tutorial names, in place of deleting migrations", () => {
    const tutorial = fs.readFileSync(
      path.join(ROOT, "docs/tutorials/fork-and-rebrand.md"),
      "utf-8",
    );

    expect(tutorial).toContain(`node ${COMMAND}\n`);
    expect(fs.readFileSync(path.join(ROOT, COMMAND), "utf-8")).toContain(
      `"${TEMPLATE}"`,
    );
    expect(tutorial).not.toContain("src/migrations/2025");
  });
});
