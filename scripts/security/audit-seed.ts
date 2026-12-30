import path from "node:path";
import { Sequelize } from "sequelize";

/** Where the seed leaves what the probes need. `tmp/` is ignored by git. */
export const AUDIT_DIR = path.resolve(process.cwd(), "tmp/security/audit");
export const SEED_FILE = path.join(AUDIT_DIR, "seed.json");

/** What a route's id can name. */
export type OwnedIds = {
  organization: string;
  membership: string;
  /** One they sent into their organization, which waits. */
  invite: string;
  // example-domain:start
  category: string;
  metric: string;
  settings: string;
  log: string;
  // example-domain:end
};

export type SeedMember = {
  /** `a-owner`: the organization and the role. */
  key: string;
  org: "a" | "b";
  role: "owner" | "admin" | "member";
  id: string;
  email: string;
  username: string;
  /** In every row this member owns, and in no other. */
  marker: string;
  ids: OwnedIds;
};

export type AuditSeed = {
  connection: {
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
  };
  port: number;
  /** Every seeded account has it. */
  password: string;
  members: SeedMember[];
  spareMemberships: Record<"a" | "b", string[]>;
  /** Members of organization `a` who only leave it: the others are needed to the end. */
  leavers: (Pick<SeedMember, "key" | "role" | "email"> & {
    membership: string;
  })[];
  /** One for each role that may cancel one, in organization `a`. */
  spareInvites: Record<SeedMember["role"], string>;
  knownAddresses: string[];
};

/** A connection of the scripts' own, beside the API's. It prints no SQL. */
export const connect = ({
  host,
  port,
  user,
  password,
  database,
}: AuditSeed["connection"]): Sequelize =>
  new Sequelize(database, user, password, {
    host,
    port,
    dialect: "postgres",
    logging: false,
    pool: { max: 1 },
  });
