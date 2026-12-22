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
  InviteEmailJob,
  InviteUserToOrganization,
} from "./InviteUserToOrganization.js";

/** What `src/worker.ts` runs for each invite email job (ADR-0070). */
export class SendInviteEmailHandler {
  constructor(
    private inviteUserToOrganization: InviteUserToOrganization,
    private idempotency: MessageIdempotencyPort,
  ) {}

  async handle(msg: IncomingMessage, context: MessageContext): Promise<void> {
    const { inviteId } = parseJob(msg.content);
    const messageId = msg.properties.messageId as unknown;

    // The job's writes and its record commit, then the email is sent holding no
    // connection, so no row waits on the provider. A failed send releases the record and
    // the consumer retries; a copy that meets a send in flight is retried too (ADR-0108).
    // The context frees the worker's slot at the commit, not after the send (ADR-0119).
    await runQueuedSend(
      this.idempotency,
      messageId,
      context,
      (tx) => this.inviteUserToOrganization.prepareInTransaction(inviteId, tx),
      (message) => this.inviteUserToOrganization.send(message),
    );
  }
}

/** A message no retry can fix parks at once. */
const parseJob = (content: Buffer): InviteEmailJob => {
  const { inviteId } = readJobBody(content);
  if (!isUuid(inviteId)) {
    throw new TerminalMessageError(
      "Refusing invite email job without an invite id.",
    );
  }
  return { inviteId };
};
