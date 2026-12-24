import { randomUUID } from "node:crypto";
import logger from "@/utils/logger.js";
import {
  EXCHANGES,
  QUEUES,
  ROUTING_KEYS,
} from "@/shared/application/messaging/job-routes.js";
import { runUnpublishedSend } from "@/shared/application/messaging/run-once-then-send.js";
import type { RunInBackground } from "@/shared/application/ports/BackgroundTaskPort.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import type {
  AccountNoticeJob,
  SendAccountNotice,
} from "./SendAccountNotice.js";

/**
 * Hands an account notice to the worker, as the verification email is
 * (ADR-0067, credential-changes D-05). Never fails the request that owes it: a
 * notice is sent after the change it reports has committed. With the queue off,
 * or when a publish fails, it is sent in this process after the response, which
 * is not durable: a crash loses it (ADR-0054).
 */
export class ScheduleAccountNotice {
  constructor(
    private queue: MessageQueuePort,
    private sendAccountNotice: SendAccountNotice,
    private idempotency: MessageIdempotencyPort,
    private runInBackground: RunInBackground,
  ) {}

  async execute(job: AccountNoticeJob): Promise<void> {
    const label = `account-notice:${job.notice}`;
    const meta = { userId: job.userId };
    if (!this.queue.isEnabled()) {
      this.runInBackground(
        label,
        () => this.sendAccountNotice.execute(job),
        meta,
      );
      return;
    }

    const messageId = randomUUID();
    try {
      await this.queue.publish(EXCHANGES.JOBS, job, {
        routingKey: ROUTING_KEYS.AUTH_SEND_ACCOUNT_NOTICE,
        messageId,
      });
    } catch (error) {
      logger.warn(
        "[RABBITMQ] Account notice not queued; sending it in process.",
        {
          userId: job.userId,
          notice: job.notice,
          error,
        },
      );
      this.runInBackground(
        label,
        () =>
          runUnpublishedSend(
            this.idempotency,
            { messageId, queue: QUEUES.AUTH_SEND_ACCOUNT_NOTICE },
            { email: "Account notice", meta },
            (tx) => this.sendAccountNotice.prepareInTransaction(job, tx),
            (message) => this.sendAccountNotice.send(message),
          ),
        meta,
      );
    }
  }
}
