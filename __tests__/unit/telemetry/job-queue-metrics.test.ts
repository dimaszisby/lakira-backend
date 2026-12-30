import { afterEach, describe, expect, it } from "@jest/globals";
import { metrics } from "@opentelemetry/api";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { JobSlots } from "@/shared/infrastructure/queue/JobSlots.js";
import { METRIC_VIEWS } from "@/telemetry/metric-views.js";
import {
  observeJobQueues,
  observeJobSlots,
  type QueueReading,
} from "@/telemetry/job-queue-metrics.js";

/** #561: a queue that backs up was in no metric (audit 2026-12-28, N7). */
const collector = () => {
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
  /** What one export sends: a metric's name, the queue if it names one, and the value. */
  return async () => {
    exporter.reset();
    await provider.forceFlush();
    return exporter
      .getMetrics()
      .flatMap(({ scopeMetrics }) => scopeMetrics)
      .flatMap((scope) => scope.metrics)
      .flatMap(({ descriptor, dataPoints }) =>
        dataPoints.map(({ attributes, value }) => [
          descriptor.name,
          attributes["messaging.destination.name"],
          value,
        ]),
      );
  };
};

describe("job queue metrics (#561)", () => {
  afterEach(() => metrics.disable());

  it("rises while jobs wait for a slot, and falls when one is freed", async () => {
    const collect = collector();
    const slots = new JobSlots(1);
    observeJobSlots(slots);
    const release = await slots.acquire();
    const next = slots.acquire();
    void slots.acquire();

    expect(await collect()).toEqual([
      ["jobs.slots.used", undefined, 1],
      ["jobs.slots.waiting", undefined, 2],
      ["jobs.slots.max", undefined, 1],
    ]);

    release();
    await next;
    expect(await collect()).toContainEqual([
      "jobs.slots.waiting",
      undefined,
      1,
    ]);
  });

  it("sends each queue's jobs and workers under the queue's name", async () => {
    const collect = collector();
    observeJobQueues(() => [
      { queue: "app.emails", waiting: 4, consumers: 0 },
      { queue: "app.imports", waiting: 0, consumers: 2 },
    ]);

    expect(await collect()).toEqual([
      ["jobs.queue.waiting", "app.emails", 4],
      ["jobs.queue.waiting", "app.imports", 0],
      ["jobs.queue.consumers", "app.emails", 0],
      ["jobs.queue.consumers", "app.imports", 2],
    ]);
  });

  it("says nothing of the workers on a queue that is meant to have none", async () => {
    const collect = collector();
    observeJobQueues(() => [{ queue: "app.parking", waiting: 1 }]);

    expect(await collect()).toEqual([["jobs.queue.waiting", "app.parking", 1]]);
  });

  it("sends nothing while there is no reading, rather than a 0", async () => {
    const collect = collector();
    let readings: QueueReading[] = [];
    observeJobQueues(() => readings);
    expect(await collect()).toEqual([]);

    readings = [{ queue: "app.emails", waiting: 1, consumers: 1 }];
    expect(await collect()).toHaveLength(2);
  });
});
