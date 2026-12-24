import type { Channel } from "amqplib";
import { connectRabbitMQ } from "./RabbitMQConnection.js";
import { ReopeningChannel } from "./ReopeningChannel.js";
import { QUEUES, assertParkingQueue } from "./topology.js";
import { reportError } from "@/utils/error-report.js";
import logger from "@/utils/logger.js";

export const PARKING_CHECK_INTERVAL_MS = 5 * 60_000;

/**
 * Watches the parking queue, which no consumer reads (audit 2026-11-29 Y62, ADR-0103).
 *
 * A parked job is reported as it parks, and after that nothing said it was still
 * there. The worker reads the queue's depth once its channel is up and every five minutes
 * after. While jobs wait there each reading logs a warning with the count, and the first one
 * is reported to Sentry; the next report comes only after the queue was seen empty.
 *
 * It has a channel of its own and declares only the parking queue on it, so it keeps
 * reading when a work queue is refused and its consumers are down.
 */
export class ParkingDepthMonitor {
  private readonly channel: ReopeningChannel<Channel>;
  private readonly timer: ReturnType<typeof setInterval>;
  private reported = false;
  private closed = false;

  constructor(intervalMs = PARKING_CHECK_INTERVAL_MS) {
    this.channel = new ReopeningChannel<Channel>(connectRabbitMQ(), {
      name: "parking-monitor",
      setup: assertParkingQueue,
      onError: (error) => {
        logger.error(
          "[RABBITMQ] Parking monitor's channel failed; the queue is not watched until it reopens.",
          { queue: QUEUES.PARKING, error },
        );
      },
      onConnect: () => void this.check(),
    });
    // `check` handles its own failure, so nothing awaits it.
    this.timer = setInterval(() => void this.check(), intervalMs);
    this.timer.unref();
  }

  private async check(): Promise<void> {
    try {
      const { messageCount } = await this.channel.current.checkQueue(
        QUEUES.PARKING,
      );
      if (messageCount === 0) {
        this.reported = false;
        return;
      }
      logger.warn("[RABBITMQ] Jobs are waiting in the parking queue.", {
        queue: QUEUES.PARKING,
        count: messageCount,
      });
      if (this.reported) return;
      this.reported = true;
      reportError(new Error("Jobs are waiting in the parking queue"), {
        queue: QUEUES.PARKING,
        reason: "parking-not-empty",
      });
    } catch (error) {
      // Its channel is down: the next reading, or the reopen's, tries again.
      if (this.closed) return;
      logger.warn("[RABBITMQ] Could not read the parking queue's depth.", {
        queue: QUEUES.PARKING,
        error,
      });
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    await this.channel.close();
  }
}
