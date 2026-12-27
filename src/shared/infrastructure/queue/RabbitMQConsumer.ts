import { randomUUID } from "node:crypto";
import type { ConfirmChannel, ConsumeMessage } from "amqplib";
import { connectRabbitMQ } from "./RabbitMQConnection.js";
import { UnroutableMessageError } from "./RabbitMQPublisher.js";
import { ReopeningChannel } from "./ReopeningChannel.js";
import { assertRetryTier, assertTopology, retryQueueFor } from "./topology.js";
import {
  RETRY_COUNT_HEADER,
  decideOnFailure,
  readRetryCount,
} from "./retryPolicy.js";
import { env } from "@/config/envManager.js";
import { reportError } from "@/utils/error-report.js";
import logger from "@/utils/logger.js";
import {
  REQUEST_ID_HEADER,
  REQUEST_ID_PATTERN,
  requestIdStorage,
} from "@/shared/middleware/request-id.js";
import type { MessageHandler } from "@/shared/application/ports/MessageHandlerPort.js";
import type { JobSlots } from "./JobSlots.js";

/**
 * The id a job is handled under: the publishing request's, when the header holds one the HTTP
 * middleware would honour, otherwise a minted one (audit 2026-10-20 N4). Held to the same
 * pattern, so a header cannot write arbitrary text onto the worker's log lines.
 */
const requestIdOf = (msg: ConsumeMessage): string => {
  const header: unknown = msg.properties.headers?.[REQUEST_ID_HEADER];
  return typeof header === "string" && REQUEST_ID_PATTERN.test(header)
    ? header
    : randomUUID();
};

/** Why a message went to the parking queue: the retry policy's verdict, or a path of ours. */
type ParkReason =
  | "terminal"
  | "exhausted"
  | "no-message-id"
  | "retry-publish-failed";

export interface ConsumerOptions {
  queue: string;
  handler: MessageHandler;
  /**
   * The worker's slots, shared by every consumer it holds: a job runs only
   * when one is free, so job transactions never outnumber the pool's
   * connections (ADR-0100). A job frees its slot once its transaction settles
   * (ADR-0119). Required, so no consumer can be built without them.
   */
  slots: JobSlots;
  /**
   * Whether these are bulk jobs, which leave some of the slots to the others
   * (ADR-0153). `src/worker.ts` says it of every consumer. Default false.
   */
  bulk?: boolean;
  prefetch?: number;
  /** Retries before parking. 0 parks on the first failure. */
  maxRetries?: number;
  /** Delay before the first retry; doubles with each one, up to MAX_RETRY_DELAY_MS. */
  retryBaseDelayMs?: number;
}

export class RabbitMQConsumer {
  private channel: ReopeningChannel<ConfirmChannel>;
  // The consumer is registered on the raw channel, which the wrapper does not
  // track, so only that channel can cancel it (worker-cancel-and-one-connection-per-job D-01).
  private consumerChannel: ConfirmChannel | null = null;
  private consumerTag: string | null = null;
  private stopping = false;
  private inFlight = 0;
  private drainResolvers: Array<() => void> = [];
  // Ids of retries the broker returned, until the publish that sent each one reads it. Two
  // copies of one job share an id, so if both retries are returned, one is parked and the
  // other acked: the job is in parking once, which is what a person needs.
  private readonly returned = new Set<string>();
  // Aborted by cancel(): a message still waiting for a slot then goes back to
  // the queue unstarted, and the drain does not wait on it (ADR-0100).
  private readonly stop = new AbortController();
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;

  constructor(private readonly options: ConsumerOptions) {
    // Not capped at the slots: a job holds one only for its transaction, so a
    // message past them waits for a transaction, not a send. The prefetch bounds
    // the queue's jobs in flight, sends included (ADR-0119, amending ADR-0100).
    const prefetch = options.prefetch ?? env.RABBITMQ_PREFETCH;
    this.maxRetries = options.maxRetries ?? env.RABBITMQ_MAX_RETRIES;
    this.retryBaseDelayMs =
      options.retryBaseDelayMs ?? env.RABBITMQ_RETRY_BASE_DELAY_MS;
    // Opened again when the broker closes it; the library alone would wait for a
    // reconnect that never comes while the connection stays up (ADR-0102).
    this.channel = new ReopeningChannel<ConfirmChannel>(connectRabbitMQ(), {
      name: `consumer:${options.queue}`,
      // Retries go out on this channel, and each waits for its confirm (ADR-0127).
      confirm: true,
      setup: async (ch) => {
        // RabbitMQ sends basic.return before the confirm, so the publish sees it.
        ch.on("return", (msg) => {
          const { messageId } = msg.properties;
          if (typeof messageId === "string") this.returned.add(messageId);
        });
        await assertTopology(ch);
        // A reconnect or a reopen during the drain re-runs setup: it must not consume again.
        if (this.stopping) return;
        await ch.prefetch(prefetch);
        // A message delivered on this channel and still waiting for a slot
        // when the channel closes was requeued by the broker with it: it must
        // not run here, where its ack can no longer land (ADR-0100).
        const channelGone = new AbortController();
        ch.once("close", () =>
          channelGone.abort(new Error("consumer channel closed")),
        );

        const { consumerTag } = await ch.consume(
          options.queue,
          (msg) => {
            if (!msg) {
              this.onBrokerCancel(ch);
              return;
            }
            this.dispatch(ch, msg, channelGone.signal);
          },
          { noAck: false },
        );

        // cancel() ran while consume was pending: it had no tag to cancel.
        if (this.stopping) {
          await ch.cancel(consumerTag);
          return;
        }
        this.consumerChannel = ch;
        this.consumerTag = consumerTag;
        logger.info("[RABBITMQ] Consumer registered.", {
          queue: options.queue,
          consumerTag,
          prefetch,
          maxRetries: this.maxRetries,
        });
      },
      // A failed setup is emitted here; with no listener it took the worker down (audit
      // 2026-10-20 X63). The broker closes such a channel, and it is reopened (ADR-0102).
      onError: (error) => {
        logger.error(
          "[RABBITMQ] Consumer channel failed; consuming nothing until it reopens.",
          { queue: options.queue, error },
        );
      },
      // Its consumer went with the channel; cancel() has nothing left to cancel.
      onLost: () => {
        this.consumerChannel = null;
        this.consumerTag = null;
      },
    });
  }

  /**
   * The broker cancelled the consumer: its queue was deleted. The channel stays open, so
   * nothing would reopen it, and the worker would consume nothing from the queue (#312).
   * Closing the channel hands it to the reopen, whose setup declares the queue again.
   */
  private onBrokerCancel(ch: ConfirmChannel): void {
    if (this.stopping) return;
    if (this.consumerChannel === ch) {
      this.consumerChannel = null;
      this.consumerTag = null;
    }
    logger.warn("[RABBITMQ] Consumer cancelled by the broker; reopening.", {
      queue: this.options.queue,
    });
    ch.close().catch((error: unknown) => {
      logger.warn(
        "[RABBITMQ] Could not close a cancelled consumer's channel.",
        {
          queue: this.options.queue,
          error,
        },
      );
    });
  }

  private dispatch(
    ch: ConfirmChannel,
    msg: ConsumeMessage,
    channelGone: AbortSignal,
  ): void {
    requestIdStorage.run(requestIdOf(msg), () =>
      this.handle(ch, msg, channelGone),
    );
  }

  private handle(
    ch: ConfirmChannel,
    msg: ConsumeMessage,
    channelGone: AbortSignal,
  ): void {
    this.inFlight++;

    const retryCount = readRetryCount(msg.properties.headers);

    this.runInSlot(ch, msg, retryCount, channelGone)
      .catch((error: unknown) => {
        // The channel closed under an ack or nack. The broker redelivers the message,
        // so log rather than let the rejection take the worker down.
        logger.error("[RABBITMQ] Could not settle message.", {
          messageId: msg.properties.messageId,
          queue: this.options.queue,
          error,
        });
      })
      .finally(() => {
        this.inFlight--;
        if (this.inFlight === 0) {
          this.drainResolvers.forEach((resolve) => resolve());
          this.drainResolvers = [];
        }
      });
  }

  /**
   * Waits for one of the worker's slots, runs the handler, then acks the
   * message or hands the failure to onFailure. The slot is freed as soon as
   * the job's transaction settles: the handler calls `afterTransaction`, and an
   * email job does so before its send, which holds no connection (ADR-0119).
   * A handler that never calls it frees the slot when it settles.
   */
  private async runInSlot(
    ch: ConfirmChannel,
    msg: ConsumeMessage,
    retryCount: number,
    channelGone: AbortSignal,
  ): Promise<void> {
    const { slots, bulk } = this.options;
    if (!slots.hasRoom({ bulk })) {
      logger.debug("[RABBITMQ] Message waiting for a job slot.", {
        queue: this.options.queue,
        running: slots.running,
        waiting: slots.waiting + 1,
      });
    }

    let release: () => void;
    try {
      // One signal per message, so waiters add no listeners to a shared one.
      release = await slots.acquire(
        AbortSignal.any([this.stop.signal, channelGone]),
        { bulk },
      );
    } catch {
      if (channelGone.aborted) {
        // The broker requeued it when the channel closed; a new channel
        // delivers it again.
        logger.debug(
          "[RABBITMQ] Message dropped unstarted: its channel closed.",
          {
            messageId: msg.properties.messageId,
            queue: this.options.queue,
          },
        );
        return;
      }
      // Stopping. It never started, so it goes back to the queue as it came,
      // with no retry counted; the broker delivers it again later.
      ch.nack(msg, false, true);
      logger.info("[RABBITMQ] Message returned unstarted at shutdown.", {
        messageId: msg.properties.messageId,
        queue: this.options.queue,
      });
      return;
    }

    let failure: { error: unknown } | null = null;
    try {
      await this.options.handler(msg, {
        queue: this.options.queue,
        afterTransaction: release,
      });
    } catch (error) {
      failure = { error };
    } finally {
      // Frees it once, so a handler that already called it frees nothing more.
      release();
    }

    if (failure) {
      await this.onFailure(ch, msg, retryCount, failure.error);
      return;
    }
    ch.ack(msg);
    logger.info("[RABBITMQ] Message acked.", {
      messageId: msg.properties.messageId,
      queue: this.options.queue,
    });
  }

  private async onFailure(
    ch: ConfirmChannel,
    msg: ConsumeMessage,
    retryCount: number,
    error: unknown,
  ): Promise<void> {
    const decision = decideOnFailure({
      error,
      retryCount,
      maxRetries: this.maxRetries,
      baseDelayMs: this.retryBaseDelayMs,
    });
    const context = {
      messageId: msg.properties.messageId,
      queue: this.options.queue,
      retryCount,
      error,
    };

    if (decision.action === "park") {
      this.park(ch, msg, decision.reason, context);
      return;
    }

    const { messageId } = msg.properties;
    if (typeof messageId !== "string" || messageId.length === 0) {
      // The idempotency guard refuses a message with no id, so a retry of one can only fail.
      this.park(ch, msg, "no-message-id", context);
      return;
    }

    // Publish, then ack. A crash between the two leaves a duplicate, which the idempotency
    // guard absorbs (ADR-0007); ack-then-publish would lose the message instead.
    // The message waits in the queue of its delay, declared first: the publish is
    // mandatory, so a missing queue would return it (ADR-0073).
    try {
      await assertRetryTier(ch, this.options.queue, decision.delayMs);
      await this.publishRetry(ch, msg, messageId, decision);
    } catch (publishError) {
      // Never requeue: headers cannot change on redelivery, so that would loop forever.
      // Reported with the publish failure, the reason it parked; the handler's error is
      // its cause.
      try {
        this.park(ch, msg, "retry-publish-failed", {
          ...context,
          error: new Error("Retry publish failed", { cause: publishError }),
          handlerError: context.error,
          publishError,
        });
      } catch (settleError) {
        // The channel is what failed, so its nack throws too and nothing is parked: the
        // broker took the message back and delivers it again (ADR-0127).
        logger.warn(
          "[RABBITMQ] Channel closed before the retry was confirmed; the broker redelivers the message.",
          { ...context, publishError, settleError },
        );
      }
      return;
    }

    ch.ack(msg);
    logger.warn("[RABBITMQ] Handler failed — retry scheduled.", {
      ...context,
      nextRetryCount: decision.nextRetryCount,
      delayMs: decision.delayMs,
    });
  }

  /**
   * Sends a copy of a failed message to its retry queue, on the channel the message came in
   * on, and waits for the broker's confirm. No channel but the one that must ack the message
   * can hold its retry up (ADR-0127). There is no timeout: a channel that closes fails the
   * confirms it owes, and the connection's heartbeat closes a dead one.
   */
  private async publishRetry(
    ch: ConfirmChannel,
    msg: ConsumeMessage,
    messageId: string,
    { delayMs, nextRetryCount }: { delayMs: number; nextRetryCount: number },
  ): Promise<void> {
    const retryQueue = retryQueueFor(this.options.queue, delayMs);
    try {
      await new Promise<void>((resolve, reject) => {
        ch.publish(
          "",
          retryQueue,
          msg.content,
          {
            persistent: true,
            mandatory: true,
            contentType: "application/json",
            messageId,
            headers: {
              // The id this job ran under, unless the message already carries one (N4).
              [REQUEST_ID_HEADER]: requestIdStorage.getStore(),
              ...msg.properties.headers,
              [RETRY_COUNT_HEADER]: nextRetryCount,
            },
          },
          (error: unknown) => (error ? reject(error as Error) : resolve()),
        );
      });
      if (this.returned.has(messageId)) {
        throw new UnroutableMessageError("", retryQueue);
      }
    } finally {
      this.returned.delete(messageId);
    }
  }

  /**
   * Sends a message to the parking queue: nack without requeue, which the dead-letter
   * exchange routes there. One log line for every path, so the parking queue's growth can be
   * counted from the logs, and one report to Sentry (audit 2026-11-14 Y62, ADR-0103). The
   * report carries ids and the reason, never the body.
   */
  private park(
    ch: ConfirmChannel,
    msg: ConsumeMessage,
    reason: ParkReason,
    context: { messageId: unknown; error: unknown } & Record<string, unknown>,
  ): void {
    ch.nack(msg, false, false);
    logger.error("[RABBITMQ] Message parked.", { ...context, reason });
    reportError(context.error, {
      queue: this.options.queue,
      messageId:
        typeof context.messageId === "string" && context.messageId.length > 0
          ? context.messageId
          : undefined,
      reason,
    });
  }

  async cancel(): Promise<void> {
    this.stopping = true;
    // No reopen during the drain: it would declare the topology and consume nothing.
    this.channel.stopReopening();
    this.stop.abort(new Error("consumer stopping"));
    const ch = this.consumerChannel;
    const tag = this.consumerTag;
    this.consumerChannel = null;
    this.consumerTag = null;
    if (!ch || !tag) return;
    try {
      await ch.cancel(tag);
      logger.info("[RABBITMQ] Consumer cancelled.", {
        queue: this.options.queue,
      });
    } catch {
      // channel may already be closed during hard shutdown
    }
  }

  async drain(timeoutMs = 30_000): Promise<void> {
    if (this.inFlight === 0) return;

    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        logger.warn("[RABBITMQ] Drain timeout — forcing shutdown.", {
          queue: this.options.queue,
          inFlight: this.inFlight,
        });
        resolve();
      }, timeoutMs);

      this.drainResolvers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async close(drainTimeoutMs?: number): Promise<void> {
    await this.cancel();
    await this.drain(drainTimeoutMs);
    await this.channel.close();
  }
}
