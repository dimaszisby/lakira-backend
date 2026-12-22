import { TerminalMessageError } from "@/shared/application/errors/TerminalMessageError.js";
import {
  isUuid,
  readJobBody,
} from "@/shared/application/messaging/job-body.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import { runQueuedSend } from "@/shared/application/messaging/run-once-then-send.js";
import type {
  IncomingMessage,
  MessageContext,
} from "@/shared/application/ports/MessageHandlerPort.js";
import type { RequestEmailVerification } from "./RequestEmailVerification.js";

/** The whole message: who to email. Nothing else rides the broker (durable-verification-email D-02). */
export type VerificationEmailJob = { userId: string };

/** What `src/worker.ts` runs for each verification-email job. */
export class SendVerificationEmailHandler {
  constructor(
    private requestEmailVerification: RequestEmailVerification,
    private idempotency: MessageIdempotencyPort,
  ) {}

  async handle(msg: IncomingMessage, context: MessageContext): Promise<void> {
    const { userId } = parseJob(msg.content);
    const messageId = msg.properties.messageId as unknown;

    // The job's writes and its record commit, then the email is sent holding no
    // connection, so no row waits on the provider. A failed send releases the record and
    // the consumer retries; a copy that meets a send in flight is retried too (ADR-0108).
    // The context frees the worker's slot at the commit, not after the send (ADR-0119).
    await runQueuedSend(
      this.idempotency,
      messageId,
      context,
      (tx) => this.requestEmailVerification.prepareInTransaction(userId, tx),
      (message) => this.requestEmailVerification.send(message),
    );
  }
}

/** A message no retry can fix parks at once. */
const parseJob = (content: Buffer): VerificationEmailJob => {
  const { userId } = readJobBody(content);
  if (!isUuid(userId)) {
    throw new TerminalMessageError(
      "Refusing verification-email job without a user id.",
    );
  }
  return { userId };
};
