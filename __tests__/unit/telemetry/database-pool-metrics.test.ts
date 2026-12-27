import { afterEach, describe, expect, it } from "@jest/globals";
import { metrics } from "@opentelemetry/api";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { Sequelize } from "sequelize";
import { METRIC_VIEWS } from "@/telemetry/metric-views.js";
import { observeDatabasePool } from "@/telemetry/database-pool-metrics.js";

/** #241: Sequelize's pool is its own, so nothing else counts it. */
const collect = async (sequelize: Sequelize) => {
  const exporter = new InMemoryMetricExporter(
    AggregationTemporality.CUMULATIVE,
  );
  const provider = new MeterProvider({
    views: METRIC_VIEWS,
    readers: [
      new PeriodicExportingMetricReader({
        exporter,
        exportIntervalMillis: 60_000,
        exportTimeoutMillis: 1_000,
      }),
    ],
  });
  metrics.setGlobalMeterProvider(provider);
  observeDatabasePool(sequelize);
  await provider.forceFlush();
  const found = exporter
    .getMetrics()
    .flatMap(({ scopeMetrics }) => scopeMetrics)
    .flatMap((scope) => scope.metrics)
    .flatMap(({ descriptor, dataPoints }) =>
      dataPoints.map(({ attributes, value }) => [
        descriptor.name,
        attributes["db.client.connection.state"],
        value,
      ]),
    );
  await provider.shutdown();
  return found;
};

describe("observeDatabasePool (#241)", () => {
  afterEach(() => metrics.disable());

  // The real class, with no database: a release of Sequelize that moves its pool fails this.
  it("reads the pool Sequelize really has", async () => {
    const sequelize = new Sequelize("postgres://u:p@127.0.0.1:1/none", {
      logging: false,
      pool: { max: 7, min: 0 },
    });
    await expect(collect(sequelize)).resolves.toEqual([
      ["db.client.connection.count", "used", 0],
      ["db.client.connection.count", "idle", 0],
      ["db.client.connection.max", undefined, 7],
      ["db.client.connection.pending_requests", undefined, 0],
    ]);
  });

  it("tells used from idle, and counts who waits", async () => {
    const pool = { size: 5, using: 4, waiting: 3, maxSize: 5 };
    await expect(
      collect({ connectionManager: { pool } } as never),
    ).resolves.toEqual([
      ["db.client.connection.count", "used", 4],
      ["db.client.connection.count", "idle", 1],
      ["db.client.connection.max", undefined, 5],
      ["db.client.connection.pending_requests", undefined, 3],
    ]);
  });

  it("reports nothing when there is no pool to read", async () => {
    await expect(collect({} as never)).resolves.toEqual([]);
  });
});
