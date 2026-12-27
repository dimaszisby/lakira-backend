import { metrics } from "@opentelemetry/api";
import type { Sequelize } from "sequelize";

/** The parts of Sequelize's pool that are read. Its types leave the pool out. */
type Pool = { size: number; using: number; waiting: number; maxSize: number };

const poolOf = (sequelize: Sequelize): Pool | undefined =>
  (sequelize as unknown as { connectionManager?: { pool?: Pool } })
    .connectionManager?.pool;

/**
 * Reports how full the database pool is, and how many callers wait for a connection. Sequelize
 * has a pool of its own, which the `pg` instrumentation doesn't see. The names are
 * OpenTelemetry's for any pool. With telemetry off, this registers nothing.
 */
export const observeDatabasePool = (sequelize: Sequelize): void => {
  const meter = metrics.getMeter("database-pool");

  meter
    .createObservableUpDownCounter("db.client.connection.count", {
      description: "Connections in the pool, by state",
      unit: "{connection}",
    })
    .addCallback((result) => {
      const pool = poolOf(sequelize);
      if (!pool) return;
      result.observe(pool.using, { "db.client.connection.state": "used" });
      result.observe(Math.max(pool.size - pool.using, 0), {
        "db.client.connection.state": "idle",
      });
    });

  meter
    .createObservableUpDownCounter("db.client.connection.max", {
      description: "The most connections the pool may hold",
      unit: "{connection}",
    })
    .addCallback((result) => {
      const pool = poolOf(sequelize);
      if (pool) result.observe(pool.maxSize);
    });

  meter
    .createObservableUpDownCounter("db.client.connection.pending_requests", {
      description: "Callers waiting for a connection",
      unit: "{request}",
    })
    .addCallback((result) => {
      const pool = poolOf(sequelize);
      if (pool) result.observe(pool.waiting);
    });
};
