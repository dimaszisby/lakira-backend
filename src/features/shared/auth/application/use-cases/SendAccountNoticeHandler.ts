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
import {
  ACCOUNT_NOTICES,
  type AccountNotice,
  type AccountNoticeJob,
  type SendAccountNotice,
} from "./SendAccountNotice.js";

/** What `src/worker.ts` runs for each account-notice job (credential-changes D-05). */
export class SendAccountNoticeHandler {
  constructor(
    private sendAccountNotice: SendAccountNotice,
    private idempotency: MessageIdempotencyPort,
  ) {}

  async handle(msg: IncomingMessage, context: MessageContext): Promise<void> {
    const job = parseJob(msg.content);
    const messageId = msg.properties.messageId as unknown;

    // The job's writes and its record commit, then the email is sent holding no
    // connection, so no row waits on the provider. A failed send releases the record and
    // the consumer retries; a copy that meets a send in flight is retried too (ADR-0108).
    // The context frees the worker's slot at the commit, not after the send (ADR-0119).
    await runQueuedSend(
      this.idempotency,
      messageId,
      context,
      (tx) => this.sendAccountNotice.prepareInTransaction(job, tx),
      (message) => this.sendAccountNotice.send(message),
    );
  }
}

const isAccountNotice = (value: unknown): value is AccountNotice =>
  typeof value === "string" &&
  (ACCOUNT_NOTICES as readonly string[]).includes(value);

/** A message no retry can fix parks at once. */
const parseJob = (content: Buffer): AccountNoticeJob => {
  const { userId, notice, requestId } = readJobBody(content);
  if (!isUuid(userId)) {
    throw new TerminalMessageError(
      "Refusing account-notice job without a user id.",
    );
  }
  if (!isAccountNotice(notice)) {
    throw new TerminalMessageError(
      "Refusing account-notice job with an unknown notice.",
    );
  }
  if (notice === "email_change_requested") {
    if (!isUuid(requestId)) {
      throw new TerminalMessageError(
        "Refusing email-change notice job without a request id.",
      );
    }
    return { userId, notice, requestId };
  }
  return { userId, notice };
};
