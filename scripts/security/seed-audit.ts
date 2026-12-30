import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import logger from "../logger.js";
import {
  auditDatabaseName,
  requireAuditDatabase,
  requireLocalHost,
} from "./audit-target.js";
import {
  AUDIT_DIR,
  connect,
  SEED_FILE,
  type AuditSeed,
  type SeedMember,
} from "./audit-seed.js";

/**
 * Sets up a security audit (#349): a new database on this machine, two organizations
 * with an owner, an admin and a member in each, and data that belongs to each of them.
 *
 *   npm run security:audit:seed
 *   node --env-file=tmp/security/audit/api.env --import ./dist/instrument.js dist/server.js
 *   npm run security:audit:probe
 *
 * It takes the database server and Redis from `.env.test` or the shell, creates a
 * database, and touches no other. It drops nothing: throw the container away.
 */

const API_ENV_FILE = path.join(AUDIT_DIR, "api.env");
const ROLES = ["owner", "admin", "member"] as const;
const ORGANIZATIONS = ["a", "b"] as const;
/** Members the role probe may change and remove. */
const SPARES = 6;
/** Accounts the enumeration probe signs in to with a wrong password. */
const KNOWN_ADDRESSES = 12;

const setting = (name: string, fallback?: string): string => {
  const value = process.env[name] || fallback;
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const createDatabase = async (connection: AuditSeed["connection"]) => {
  const server = connect({ ...connection, database: "postgres" });
  try {
    // Fails if the name is taken, so no database that exists is ever written to.
    await server.query(
      `CREATE DATABASE "${requireAuditDatabase(connection.database)}"`,
    );
  } finally {
    await server.close();
  }
};

const migrate = () => {
  const result = spawnSync(
    "npx",
    [
      "sequelize-cli",
      "db:migrate",
      "--config",
      "src/config/config.cjs",
      "--migrations-path",
      "src/migrations",
    ],
    { env: process.env, encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(`The migrations failed:\n${result.stdout}${result.stderr}`);
  }
};

const seedRows = async (password: string) => {
  // Loaded now, not at the top: loading them reads the settings and opens the pool.
  const { sequelize, models } = await import("@/infrastructure/db/models.js");
  const { BcryptPasswordHasher } =
    await import("@/features/auth/infrastructure/providers/BcryptPasswordHasher.js");
  const hash = await new BcryptPasswordHasher().hash(password);
  const now = new Date();
  // Redis counts wrong guesses by address, and outlives a seed.
  const run = randomBytes(4).toString("hex");

  const addUser = async (name: string) => {
    const user = await models.User.create({
      id: randomUUID(),
      email: `${name.replaceAll("_", "-")}-${run}@audit.example.com`,
      username: `audit_${name}`,
      password: hash,
      isPublicProfile: false,
      emailVerifiedAt: now,
    });
    return { id: user.id, email: user.email, username: user.username };
  };
  const addMembership = async (
    userId: string,
    organizationId: string,
    role: (typeof ROLES)[number],
  ) => {
    const membership = await models.Membership.create({
      id: randomUUID(),
      userId,
      organizationId,
      role,
      status: "active",
      joinedAt: now,
    });
    return membership.id;
  };

  const addInvite = async (
    name: string,
    organizationId: string,
    invitedByUserId: string,
  ) => {
    const invite = await models.OrganizationInvite.create({
      id: randomUUID(),
      organizationId,
      email: `${name}@audit.example.com`,
      role: "member",
      tokenHash: randomBytes(32).toString("hex"),
      invitedByUserId,
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
    });
    return invite.id;
  };

  try {
    const members: SeedMember[] = [];
    const spareInvites = {} as AuditSeed["spareInvites"];
    const spareMemberships: AuditSeed["spareMemberships"] = { a: [], b: [] };
    const leavers: AuditSeed["leavers"] = [];

    for (const org of ORGANIZATIONS) {
      const organizationId = randomUUID();
      await models.Organization.create({
        id: organizationId,
        name: `Audit ${org}`,
        slug: `audit-${org}-${organizationId.slice(0, 8)}`,
      });

      for (const role of ROLES) {
        const user = await addUser(`${org}_${role}`);
        const membership = await addMembership(user.id, organizationId, role);
        // In every row this member owns, and in no other: a response that holds it
        // shows their data.
        const marker = `mark-${randomBytes(6).toString("hex")}`;
        // example-domain:start
        const owned = { organizationId, createdAt: now, updatedAt: now };
        const category = await models.MetricCategory.create({
          ...owned,
          id: randomUUID(),
          userId: user.id,
          name: marker,
          color: "#123456",
          icon: "A",
        });
        const metric = await models.Metric.create({
          ...owned,
          id: randomUUID(),
          userId: user.id,
          categoryId: category.id,
          name: marker,
          defaultUnit: "count",
          description: marker,
          isPublic: false,
        });
        const settings = await models.MetricSettings.create({
          ...owned,
          id: randomUUID(),
          metricId: metric.id,
          goalEnabled: true,
          goalType: "cumulative",
          goalValue: 100,
          timeFrameEnabled: false,
          alertEnabled: false,
          displayOptions: {
            showOnDashboard: true,
            priority: 1,
            chartType: "line",
            color: "#123456",
          },
          isAchieved: false,
          isActive: true,
        });
        const log = await models.MetricLog.create({
          ...owned,
          id: randomUUID(),
          metricId: metric.id,
          logValue: 7,
          type: "manual",
          loggedAt: now,
        });
        // example-domain:end
        const invite = await addInvite(marker, organizationId, user.id);
        if (org === "a") {
          spareInvites[role] = await addInvite(
            `spare-${role}`,
            organizationId,
            user.id,
          );
        }
        members.push({
          key: `${org}-${role}`,
          org,
          role,
          ...user,
          marker,
          ids: {
            organization: organizationId,
            membership,
            invite,
            // example-domain:start
            category: category.id,
            metric: metric.id,
            settings: settings.id,
            log: log.id,
            // example-domain:end
          },
        });
      }

      for (let i = 0; i < SPARES; i += 1) {
        const spare = await addUser(`${org}_spare_${i}`);
        spareMemberships[org].push(
          await addMembership(spare.id, organizationId, "member"),
        );
      }
    }

    for (const role of ["admin", "member"] as const) {
      const { id, email } = await addUser(`a_leaver_${role}`);
      leavers.push({
        key: `a-leaver-${role}`,
        role,
        email,
        membership: await addMembership(id, members[0].ids.organization, role),
      });
    }

    const knownAddresses: string[] = [];
    for (let i = 0; i < KNOWN_ADDRESSES; i += 1) {
      knownAddresses.push((await addUser(`known_${i}`)).email);
    }
    return {
      members,
      spareMemberships,
      leavers,
      spareInvites,
      knownAddresses,
    };
  } finally {
    await sequelize.close();
  }
};

/** The API's settings. Limits the matrix would trip are raised; the lockout is the real one. */
const apiEnv = (seed: AuditSeed): Record<string, string> => {
  const { host, port, user, password, database } = seed.connection;
  const plenty = "100000";
  return {
    NODE_ENV: "development",
    PORT: String(seed.port),
    DB_HOST: host,
    DB_PORT: String(port),
    DB_USER: user,
    DB_PASSWORD: password,
    DB_NAME: database,
    DEVELOPMENT_DATABASE_URL: databaseUrl(seed.connection),
    JWT_SECRET: randomBytes(48).toString("base64url"),
    REDIS_HOST: requireLocalHost("REDIS_HOST", process.env.REDIS_HOST),
    REDIS_PORT: setting("REDIS_PORT", "6379"),
    REDIS_PASSWORD: process.env.REDIS_PASSWORD ?? "",
    RABBITMQ_ENABLED: "false",
    ENABLE_DUMMY_ENDPOINTS: "true",
    // Nothing leaves this machine, whatever a .env file here says.
    EMAIL_PROVIDER: "console",
    SENTRY_DSN: "",
    TRUST_PROXY: "1",
    RATE_LIMIT_GLOBAL_MAX: plenty,
    RATE_LIMIT_USER_MAX: plenty,
    RATE_LIMIT_ANALYTICS_MAX: plenty,
    RATE_LIMIT_SWITCH_ORG_MAX: plenty,
    RATE_LIMIT_INVITE_USER_MAX: plenty,
    RATE_LIMIT_PASSWORD_RESET_IP_MAX: plenty,
    RATE_LIMIT_PASSWORD_RESET_EMAIL_MAX: plenty,
  };
};

const databaseUrl = ({
  host,
  port,
  user,
  password,
  database,
}: AuditSeed["connection"]): string => {
  const url = new URL("postgres://localhost");
  url.hostname = host;
  url.port = String(port);
  url.username = encodeURIComponent(user);
  url.password = encodeURIComponent(password);
  url.pathname = database;
  return url.href;
};

const main = async () => {
  if (!["development", "test", undefined].includes(process.env.NODE_ENV)) {
    throw new Error(
      `The audit's seed does not run with NODE_ENV=${process.env.NODE_ENV}.`,
    );
  }
  const connection = {
    host: requireLocalHost("DB_HOST", process.env.DB_HOST),
    port: Number(setting("DB_PORT", "5432")),
    user: setting("DB_USER"),
    password: setting("DB_PASSWORD"),
    database: auditDatabaseName(new Date()),
  };
  requireLocalHost("REDIS_HOST", process.env.REDIS_HOST);

  await createDatabase(connection);
  // What the migrations and the models below connect to.
  process.env.NODE_ENV = "test";
  process.env.DB_NAME = connection.database;
  process.env.TEST_DATABASE_URL = databaseUrl(connection);
  delete process.env.DATABASE_URL;
  migrate();

  const password = `Aa1!${randomBytes(12).toString("base64url")}`;
  const seed: AuditSeed = {
    connection,
    port: Number(setting("AUDIT_API_PORT", "5055")),
    password,
    ...(await seedRows(password)),
  };

  // Only this user may read them: they hold the passwords and the token secret.
  fs.mkdirSync(AUDIT_DIR, { recursive: true });
  fs.writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2), { mode: 0o600 });
  fs.writeFileSync(
    API_ENV_FILE,
    Object.entries(apiEnv(seed))
      .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
      .join("\n"),
    { mode: 0o600 },
  );

  logger.info(`[security:audit:seed] Created ${connection.database}`);
  logger.info(
    `[security:audit:seed] Start the built API with: node --env-file=${path.relative(process.cwd(), API_ENV_FILE)} --import ./dist/instrument.js dist/server.js`,
  );
};

main().catch((error: unknown) => {
  logger.error(`[security:audit:seed] ${String(error)}`);
  process.exitCode = 1;
});
