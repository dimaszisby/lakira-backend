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
import type { RequestEmailVerification } from "./RequestEmailVerification.js";
import type { VerificationEmailJob } from "./SendVerificationEmailHandler.js";

export type ScheduleEmailVerificationInput = {
  userId: string;
  /** Why the email is owed; names the in-process task in the logs (ADR-0054). */
  reason: "register" | "resend";
};

/**
 * Hands the verification email to the worker when the queue is on, so a crash or
 * a failed send does not lose it (ADR-0067). Never fails the request: a publish
 * that throws falls back to sending in process (durable-verification-email D-04),
 * after the response, which is not durable: a crash loses it (ADR-0054).
 */
export class ScheduleEmailVerification {
  constructor(
    private queue: MessageQueuePort,
    private requestEmailVerification: RequestEmailVerification,
    private idempotency: MessageIdempotencyPort,
    private runInBackground: RunInBackground,
  ) {}

  async execute({
    userId,
    reason,
  }: ScheduleEmailVerificationInput): Promise<void> {
    const label = `verification-email:${reason}`;
    if (!this.queue.isEnabled()) {
      this.runInBackground(
        label,
        () => this.requestEmailVerification.execute({ userId }),
        { userId },
      );
      return;
    }

    const job: VerificationEmailJob = { userId };
    const messageId = randomUUID();
    try {
      await this.queue.publish(EXCHANGES.JOBS, job, {
        routingKey: ROUTING_KEYS.AUTH_SEND_VERIFICATION_EMAIL,
        messageId,
      });
    } catch (error) {
      logger.warn(
        "[RABBITMQ] Verification email not queued; sending it in process.",
        { userId, reason, error },
      );
      this.runInBackground(
        label,
        () =>
          runUnpublishedSend(
            this.idempotency,
            { messageId, queue: QUEUES.AUTH_SEND_VERIFICATION_EMAIL },
            { email: "Verification email", meta: { userId } },
            (tx) =>
              this.requestEmailVerification.prepareInTransaction(userId, tx),
            (message) => this.requestEmailVerification.send(message),
          ),
        { userId },
      );
    }
  }
}
