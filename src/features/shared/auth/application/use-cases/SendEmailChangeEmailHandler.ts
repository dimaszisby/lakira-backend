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
import type {
  EmailChangeEmailJob,
  RequestEmailChange,
} from "./RequestEmailChange.js";

/** What `src/worker.ts` runs for each email-change confirmation job (credential-changes D-05). */
export class SendEmailChangeEmailHandler {
  constructor(
    private requestEmailChange: RequestEmailChange,
    private idempotency: MessageIdempotencyPort,
  ) {}

  async handle(msg: IncomingMessage, context: MessageContext): Promise<void> {
    const { requestId } = parseJob(msg.content);
    const messageId = msg.properties.messageId as unknown;

    // The job's writes and its record commit, then the email is sent holding no
    // connection, so no row waits on the provider. A failed send releases the record and
    // the consumer retries; a copy that meets a send in flight is retried too (ADR-0108).
    // The context frees the worker's slot at the commit, not after the send (ADR-0119).
    await runQueuedSend(
      this.idempotency,
      messageId,
      context,
      (tx) => this.requestEmailChange.prepareInTransaction(requestId, tx),
      (message) => this.requestEmailChange.send(message),
    );
  }
}

/** A message no retry can fix parks at once. */
const parseJob = (content: Buffer): EmailChangeEmailJob => {
  const { requestId } = readJobBody(content);
  if (!isUuid(requestId)) {
    throw new TerminalMessageError(
      "Refusing email-change email job without a request id.",
    );
  }
  return { requestId };
};
