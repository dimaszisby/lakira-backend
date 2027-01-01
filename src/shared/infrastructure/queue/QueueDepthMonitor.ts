import type { Channel } from "amqplib";
import type { QueueReading } from "@/telemetry/job-queue-metrics.js";
import logger from "@/utils/logger.js";
import { connectRabbitMQ } from "./RabbitMQConnection.js";
import { ReopeningChannel } from "./ReopeningChannel.js";
import { QUEUES, assertTopology } from "./topology.js";

export const QUEUE_CHECK_INTERVAL_MS = 30_000;

/**
 * Reads how many jobs wait in each queue and how many workers listen to it, for the metrics
 * (#561). The API runs it, not the worker: a worker that is down could not say so.
 *
 * It reads once its channel is up and every 30 seconds after. While the broker is away, and
 * after a reading that failed, it holds none: an old number would hide the outage, and a 0 would
 * say that no worker is there. Its channel is its own, so a refused reading never closes the
 * publisher's.
 */
export class QueueDepthMonitor {
  private readonly channel: ReopeningChannel<Channel>;
  private readonly timer: ReturnType<typeof setInterval>;
  private up = false;
  private latest: readonly QueueReading[] = [];

  constructor(intervalMs = QUEUE_CHECK_INTERVAL_MS) {
    this.channel = new ReopeningChannel<Channel>(connectRabbitMQ(), {
      name: "queue-depth-monitor",
      // Asking about a queue nobody has declared closes the channel.
      setup: assertTopology,
      onError: (error) => {
        logger.error(
          "[RABBITMQ] Queue monitor's channel failed; the queues' depth is not read until it reopens.",
          { error },
        );
      },
      onConnect: () => {
        this.up = true;
        void this.check();
      },
      onLost: () => {
        this.up = false;
        this.latest = [];
      },
    });
    // `check` handles its own failure, so nothing awaits it.
    this.timer = setInterval(() => void this.check(), intervalMs);
    this.timer.unref();
  }

  /** The last reading of every queue, or none. */
  get readings(): readonly QueueReading[] {
    return this.latest;
  }

  private async check(): Promise<void> {
    if (!this.up) return;
    try {
      const channel = this.channel.current;
      this.latest = await Promise.all(
        Object.values(QUEUES).map(async (queue) => {
          const { messageCount, consumerCount } =
            await channel.checkQueue(queue);
          return queue === QUEUES.PARKING
            ? { queue, waiting: messageCount } // no consumer reads it, by design
            : { queue, waiting: messageCount, consumers: consumerCount };
        }),
      );
    } catch (error) {
      // The channel closed under the reading: its close has decided what is kept.
      if (!this.up) return;
      this.latest = [];
      logger.warn("[RABBITMQ] Could not read the queues' depth.", { error });
    }
  }

  /** Stops reading. The last reading stays, for the metrics sent as the process stops. */
  async close(): Promise<void> {
    this.up = false;
    clearInterval(this.timer);
    await this.channel.close();
  }
}
