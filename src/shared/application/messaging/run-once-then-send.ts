import logger from "@/utils/logger.js";
import type {
  IdempotencyKey,
  IdempotencyOutcome,
  MessageIdempotencyPort,
} from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export type RunOnceThenSendOptions = {
  /**
   * Release the job's record when the send fails, so the worker can run a copy that reached
   * the broker. Default true. The invite turns it off: its fallback deletes the invite after
   * a failed send, so a copy has nothing to send, and one run between the release and the
   * delete would email a link the delete then kills.
   */
  releaseOnFailure?: boolean;
};

/**
 * Runs a queued job in this process, after its publish failed: the job's writes and its
 * dedup record commit first, under the key the worker would use, and only then is the
 * message sent, holding no connection (ADR-0105). A request that waited on the email
 * provider inside a transaction held a pooled connection for the send, and enough of them
 * at once starved every other request of the pool (audit 2026-11-29, X62).
 *
 * When the send fails, the record is released, so a copy that reaches the worker after
 * the release still runs. A copy the worker takes during the send reads the committed
 * record as a duplicate and is acked; if the send then fails, that email is lost. Inside
 * one transaction the worker's insert waited for the rollback instead (ADR-0105,
 * Consequences). The send's error is rethrown either way.
 *
 * The worker does not use this: it sends inside the transaction, so a failed send rolls
 * back and is retried (ADR-0077, ADR-0100).
 */
export async function runOnceThenSend<Message>(
  idempotency: MessageIdempotencyPort,
  key: IdempotencyKey,
  prepare: (tx: PersistenceTransaction) => Promise<Message | null>,
  send: (message: Message) => Promise<void>,
  { releaseOnFailure = true }: RunOnceThenSendOptions = {},
): Promise<IdempotencyOutcome> {
  // A holder, not a `let`: TypeScript does not see an assignment made inside the callback.
  const prepared: { message: Message | null } = { message: null };
  const outcome = await idempotency.runOnce(key, async (tx) => {
    prepared.message = await prepare(tx);
  });
  const { message } = prepared;
  if (outcome === "duplicate" || message === null) return outcome;

  try {
    await send(message);
  } catch (error) {
    if (releaseOnFailure) await releaseQuietly(idempotency, key);
    throw error;
  }
  return outcome;
}

/** A failed release is logged by key; the send's error is the one the caller sees. */
const releaseQuietly = async (
  idempotency: MessageIdempotencyPort,
  key: IdempotencyKey,
): Promise<void> => {
  try {
    await idempotency.release(key);
  } catch (releaseError) {
    logger.error(
      "[RABBITMQ] Could not release a job whose send failed; the worker will skip it.",
      { messageId: key.messageId, queue: key.queue, error: releaseError },
    );
  }
};
