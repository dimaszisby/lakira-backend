import { Transaction, UniqueConstraintError } from "sequelize";
import sequelize from "@/config/db.js";
import logger from "@/utils/logger.js";
import { ProcessedMessage } from "./persistence/processed-message.sequelize.js";
import { TerminalMessageError } from "@/shared/application/errors/TerminalMessageError.js";
import type {
  IdempotencyKey,
  IdempotencyOutcome,
  MessageIdempotencyPort,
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

export class SequelizeMessageIdempotency implements MessageIdempotencyPort {
  async runOnce(
    { messageId, queue, organizationId = null }: IdempotencyKey,
    work: (tx: PersistenceTransaction) => Promise<void>,
  ): Promise<IdempotencyOutcome> {
    assertUsableMessageId(messageId);

    try {
      await sequelize.transaction(async (transaction: Transaction) => {
        // Only this insert may signal a duplicate. A unique violation raised by `work`
        // must fail the message, not be mistaken for a skip — that would lose work.
        try {
          await ProcessedMessage.create(
            { messageId, queue, organizationId },
            { transaction },
          );
        } catch (error) {
          if (error instanceof UniqueConstraintError) {
            throw new DuplicateMessage();
          }
          throw error;
        }

        await work(transaction);
      });
      return "processed";
    } catch (error) {
      if (error instanceof DuplicateMessage) {
        return "duplicate";
      }
      throw error;
    }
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
