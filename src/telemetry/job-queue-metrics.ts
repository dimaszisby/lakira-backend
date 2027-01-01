import { metrics } from "@opentelemetry/api";

/** One work queue as the broker last described it. */
export interface QueueReading {
  queue: string;
  /** Jobs that no worker has taken. */
  waiting: number;
  /** Workers listening. Left out for a queue that is meant to have none. */
  consumers?: number;
}

/** The parts of `JobSlots` that are read. */
type Slots = { readonly running: number; waiting: number; size: number };

/**
 * Reports the worker's job slots: how many jobs run, how many wait for a slot, and the limit
 * (#561). With telemetry off, this registers nothing.
 *
 * It doesn't show every backlog. A job frees its slot before it sends its email (ADR-0119), so
 * jobs behind a slow provider wait for no slot, and a worker that is down reports nothing:
 * `observeJobQueues` shows both.
 */
export const observeJobSlots = (slots: Slots): void => {
  const meter = metrics.getMeter("job-queue");

  meter
    .createObservableUpDownCounter("jobs.slots.used", {
      description: "Jobs running, each holding a slot",
      unit: "{job}",
    })
    .addCallback((result) => result.observe(slots.running));
  meter
    .createObservableUpDownCounter("jobs.slots.waiting", {
      description: "Jobs waiting for a slot",
      unit: "{job}",
    })
    .addCallback((result) => result.observe(slots.waiting));
  meter
    .createObservableUpDownCounter("jobs.slots.max", {
      description: "The most jobs the worker runs at once",
      unit: "{job}",
    })
    .addCallback((result) => result.observe(slots.size));
};

/**
 * Reports the jobs waiting in each queue and the workers listening to it, from the last
 * readings (#561). With no reading it sends nothing: a 0 would say that no worker is there.
 */
export const observeJobQueues = (
  readings: () => readonly QueueReading[],
): void => {
  const meter = metrics.getMeter("job-queue");

  meter
    .createObservableUpDownCounter("jobs.queue.waiting", {
      description: "Jobs in the queue that no worker has taken",
      unit: "{job}",
    })
    .addCallback((result) => {
      for (const { queue, waiting } of readings()) {
        result.observe(waiting, { "messaging.destination.name": queue });
      }
    });
  meter
    .createObservableUpDownCounter("jobs.queue.consumers", {
      description: "Workers listening to the queue",
      unit: "{consumer}",
    })
    .addCallback((result) => {
      for (const { queue, consumers } of readings()) {
        if (consumers === undefined) continue;
        result.observe(consumers, { "messaging.destination.name": queue });
      }
    });
};
