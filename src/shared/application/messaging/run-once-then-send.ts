import logger from "@/utils/logger.js";
import type {
  IdempotencyKey,
  IdempotencyOutcome,
  MessageIdempotencyPort,
} from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { MessageContext } from "@/shared/application/ports/MessageHandlerPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { SendInFlightError } from "@/shared/application/errors/SendInFlightError.js";

export type RunOnceThenSendOptions = {
  /**
   * Called once the job's transaction has settled, committed or rolled back, whatever the
   * outcome, and before the send: the worker frees the job's slot there, so a slow send
   * holds back no other queue's jobs (ADR-0119).
   */
  afterTransaction?: () => void;
};

/**
 * Runs an email job so that no transaction is open while it sends, in the worker and in
 * the API's fallback after a failed publish (ADR-0105, ADR-0108):
 *
 * 1. the job's writes and its dedup record commit, the record pending;
 * 2. the message is sent, holding no connection;
 * 3. the record is marked complete.
 *
 * A job that owes no email marks its record complete at once. When the send fails, the
 * record is released and the error rethrown, so the next delivery runs the job again.
 * A copy that meets a pending record resolves "in-flight" while the send may still be
 * running, and runs the job again once the adapter's bound has passed: its sender is
 * taken for dead (ADR-0108). A job sending inside its transaction held its rows for the
 * send, and a password change for the same user waited on it (audit 2026-12-04, X62).
 */
export async function runOnceThenSend<Message>(
  idempotency: MessageIdempotencyPort,
  key: IdempotencyKey,
  prepare: (tx: PersistenceTransaction) => Promise<Message | null>,
  send: (message: Message) => Promise<void>,
  { afterTransaction }: RunOnceThenSendOptions = {},
): Promise<IdempotencyOutcome> {
  // A holder, not a `let`: TypeScript does not see an assignment made inside the callback.
  const prepared: { message: Message | null } = { message: null };
  let outcome: IdempotencyOutcome;
  try {
    outcome = await idempotency.runOnce(
      key,
      async (tx) => {
        prepared.message = await prepare(tx);
      },
      { pending: true },
    );
  } finally {
    // The connection is back in the pool whichever way runOnce settled.
    afterTransaction?.();
  }
  if (outcome !== "processed") return outcome;

  const { message } = prepared;
  if (message !== null) {
    try {
      await send(message);
    } catch (error) {
      await releaseQuietly(idempotency, key);
      throw error;
    }
  }
  await completeQuietly(idempotency, key);
  return outcome;
}

/**
 * For a worker's email handler: a copy in flight is retried by the consumer, never acked,
 * so a send that then fails is still made by a later delivery (#378, ADR-0108). It takes
 * the handler's whole context, so the job's slot is freed once its transaction settles,
 * never held through the send (ADR-0119).
 */
export async function runQueuedSend<Message>(
  idempotency: MessageIdempotencyPort,
  messageId: unknown,
  { queue, afterTransaction }: MessageContext,
  prepare: (tx: PersistenceTransaction) => Promise<Message | null>,
  send: (message: Message) => Promise<void>,
): Promise<void> {
  const key: IdempotencyKey = { messageId, queue };
  const outcome = await runOnceThenSend(idempotency, key, prepare, send, {
    afterTransaction,
  });
  if (outcome === "in-flight") {
    throw new SendInFlightError(key.messageId, key.queue);
  }
  if (outcome === "duplicate") {
    logger.info("[RABBITMQ] Duplicate message skipped.", {
      messageId: key.messageId,
      queue: key.queue,
    });
  }
}

/**
 * For the API, after a publish that failed: the job itself, in this process, under the id it
 * was published with. The publish may still have reached the broker, so whichever of this and
 * the worker runs second sends nothing (queue-failure-paths D-03, ADR-0080; audit 2026-10-20
 * X68). It sends after the commit, holding no connection, and a failed send is rethrown and
 * leaves the job to the worker (ADR-0105). `email` and `meta`, ids only, name the job in the
 * log line that says the worker has it.
 */
export async function runUnpublishedSend<Message>(
  idempotency: MessageIdempotencyPort,
  key: IdempotencyKey,
  { email, meta }: { email: string; meta: Record<string, unknown> },
  prepare: (tx: PersistenceTransaction) => Promise<Message | null>,
  send: (message: Message) => Promise<void>,
): Promise<void> {
  const outcome = await runOnceThenSend(idempotency, key, prepare, send);
  if (outcome !== "processed") {
    logger.info(`[RABBITMQ] ${email} sent, or being sent, by the worker.`, {
      ...meta,
      messageId: key.messageId,
    });
  }
}

/**
 * A failed completion is logged by key: the email went out, and a later copy that finds
 * the record still pending past the bound sends it once more (ADR-0108).
 */
const completeQuietly = async (
  idempotency: MessageIdempotencyPort,
  key: IdempotencyKey,
): Promise<void> => {
  try {
    await idempotency.complete(key);
  } catch (completeError) {
    logger.error(
      "[RABBITMQ] Could not mark a sent job complete; a later copy may send it again.",
      { messageId: key.messageId, queue: key.queue, error: completeError },
    );
  }
};

/** A failed release is logged by key; the send's error is the one the caller sees. */
const releaseQuietly = async (
  idempotency: MessageIdempotencyPort,
  key: IdempotencyKey,
): Promise<void> => {
  try {
    await idempotency.release(key);
  } catch (releaseError) {
    logger.error(
      "[RABBITMQ] Could not release a job whose send failed; a later copy runs it once its bound passes.",
      { messageId: key.messageId, queue: key.queue, error: releaseError },
    );
  }
};
