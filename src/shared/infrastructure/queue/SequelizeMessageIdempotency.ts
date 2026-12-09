import { Op, Transaction, UniqueConstraintError } from "sequelize";
import sequelize from "@/config/db.js";
import logger from "@/utils/logger.js";
import { ProcessedMessage } from "./persistence/processed-message.sequelize.js";
import { TerminalMessageError } from "@/shared/application/errors/TerminalMessageError.js";
import type {
  IdempotencyKey,
  IdempotencyOutcome,
  MessageIdempotencyPort,
  RunOnceOptions,
} from "@/shared/application/ports/MessageIdempotencyPort.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

/** processed_messages.message_id is STRING(36). */
const MAX_MESSAGE_ID_LENGTH = 36;

/**
 * A message that cannot be deduplicated is refused rather than processed unguarded:
 * processing it would reintroduce the duplicate writes ADR-0007 exists to prevent, and
 * the parking lot makes the misbehaving publisher visible. Terminal: a message never
 * acquires a messageId, so retrying it is pointless.
 */
export class InvalidMessageIdError extends TerminalMessageError {
  constructor(messageId: unknown) {
    super(
      `Refusing message with unusable messageId (${String(messageId)}): ` +
        `idempotency requires a string of 1-${MAX_MESSAGE_ID_LENGTH} characters.`,
    );
    this.name = "InvalidMessageIdError";
  }
}

/** Rolls the transaction back when the dedup insert hits an existing row. */
class DuplicateMessage extends Error {}

export type SequelizeMessageIdempotencyOptions = {
  /**
   * How long a pending record may stay pending before its sender is taken for dead and
   * the job runs again (ADR-0108). Needed only by an adapter whose callers record
   * pending runs; the auth feature passes the send timeout plus a margin.
   */
  pendingStaleAfterMs?: number;
};

export class SequelizeMessageIdempotency implements MessageIdempotencyPort {
  private readonly pendingStaleAfterMs: number | undefined;

  constructor({
    pendingStaleAfterMs,
  }: SequelizeMessageIdempotencyOptions = {}) {
    if (
      pendingStaleAfterMs !== undefined &&
      !(Number.isSafeInteger(pendingStaleAfterMs) && pendingStaleAfterMs > 0)
    ) {
      throw new Error("pendingStaleAfterMs must be a positive integer.");
    }
    this.pendingStaleAfterMs = pendingStaleAfterMs;
  }

  async runOnce(
    key: IdempotencyKey,
    work: (tx: PersistenceTransaction) => Promise<void>,
    { pending = false }: RunOnceOptions = {},
  ): Promise<IdempotencyOutcome> {
    assertUsableMessageId(key.messageId);
    if (!pending) return this.attempt(key, work, false);

    const staleAfterMs = this.pendingStaleAfterMs;
    if (staleAfterMs === undefined) {
      throw new Error(
        "A pending run needs an adapter built with pendingStaleAfterMs.",
      );
    }

    const first = await this.attempt(key, work, true);
    if (first === "processed") return first;

    // The record exists. A dead sender's record is taken back, by one copy only: the
    // delete is conditional, so of two copies racing here one deletes and the other's
    // insert below meets the winner's new record (ADR-0108).
    const reclaimed = await this.reclaimStale(key, staleAfterMs);
    const state = reclaimed ? "gone" : await this.recordState(key);
    if (state === "complete") return "duplicate";
    if (state === "pending") return "in-flight";

    // Released or reclaimed: run it. One more meeting with a record means another copy
    // took it in between, and is running it now.
    const second = await this.attempt(key, work, true);
    if (second === "processed") return second;
    return (await this.recordState(key)) === "complete"
      ? "duplicate"
      : "in-flight";
  }

  async complete({ messageId, queue }: IdempotencyKey): Promise<void> {
    assertUsableMessageId(messageId);
    const [updated] = await ProcessedMessage.update(
      // The database's clock, as the claim's: the two are compared in one place.
      { completedAt: sequelize.fn("NOW") as unknown as Date },
      { where: { messageId, queue } },
    );
    if (updated === 0) {
      logger.warn("[RABBITMQ] Completed a job that had no record.", {
        messageId,
        queue,
      });
    }
  }

  /** Inserts the record and runs `work` in one transaction; "duplicate" if it exists. */
  private async attempt(
    { messageId, queue, organizationId = null }: IdempotencyKey,
    work: (tx: PersistenceTransaction) => Promise<void>,
    pending: boolean,
  ): Promise<"processed" | "duplicate"> {
    assertUsableMessageId(messageId);
    try {
      await sequelize.transaction(async (transaction: Transaction) => {
        // Only this insert may signal a duplicate. A unique violation raised by `work`
        // must fail the message, not be mistaken for a skip — that would lose work.
        try {
          await ProcessedMessage.create(
            {
              messageId,
              queue,
              organizationId,
              // Left out, the column's NOW() records it complete.
              ...(pending ? { completedAt: null } : {}),
            },
            { transaction },
          );
        } catch (error) {
          if (error instanceof UniqueConstraintError) {
            throw new DuplicateMessage();
          }
          throw error;
        }

        await work(transaction);

        // A pending claim is dated by its commit, not by the start of its transaction
        // (NOW()): a job whose writes waited on a lock would otherwise commit a record
        // already past the bound, and a copy would run it beside the sender (review L2).
        if (pending) {
          await ProcessedMessage.update(
            {
              processedAt: sequelize.fn("clock_timestamp") as unknown as Date,
            },
            { where: { messageId, queue }, transaction },
          );
        }
      });
      return "processed";
    } catch (error) {
      if (error instanceof DuplicateMessage) {
        return "duplicate";
      }
      throw error;
    }
  }

  /** Deletes a pending record older than the bound, on the database's clock. */
  private async reclaimStale(
    { messageId, queue }: IdempotencyKey,
    staleAfterMs: number,
  ): Promise<boolean> {
    assertUsableMessageId(messageId);
    // staleAfterMs is a safe positive integer, checked in the constructor.
    const deleted = await ProcessedMessage.destroy({
      where: {
        messageId,
        queue,
        completedAt: null,
        processedAt: {
          [Op.lt]: sequelize.literal(
            `NOW() - INTERVAL '${staleAfterMs} milliseconds'`,
          ),
        },
      },
    });
    if (deleted > 0) {
      logger.warn(
        "[RABBITMQ] A job's sender did not finish within its bound; running it again.",
        { messageId, queue },
      );
    }
    return deleted > 0;
  }

  private async recordState({
    messageId,
    queue,
  }: IdempotencyKey): Promise<"complete" | "pending" | "gone"> {
    assertUsableMessageId(messageId);
    const record = await ProcessedMessage.findOne({
      where: { messageId, queue },
      attributes: ["completedAt"],
    });
    if (!record) return "gone";
    return record.completedAt === null ? "pending" : "complete";
  }

  /** Deletes this key's record only: the same id under another queue stays (ADR-0105). */
  async release({ messageId, queue }: IdempotencyKey): Promise<void> {
    assertUsableMessageId(messageId);
    const deleted = await ProcessedMessage.destroy({
      where: { messageId, queue },
    });
    // Nothing to delete means the key differs from the one recorded, and the worker would
    // still read its copy as done (review L5).
    if (deleted === 0) {
      logger.warn("[RABBITMQ] Released a job that had no record.", {
        messageId,
        queue,
      });
    }
  }
}

function assertUsableMessageId(
  messageId: unknown,
): asserts messageId is string {
  if (
    typeof messageId !== "string" ||
    messageId.length === 0 ||
    messageId.length > MAX_MESSAGE_ID_LENGTH
  ) {
    throw new InvalidMessageIdError(messageId);
  }
}
