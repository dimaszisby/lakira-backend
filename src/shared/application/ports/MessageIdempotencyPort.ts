import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export type IdempotencyKey = {
  /** Taken as delivered. The adapter rejects anything it cannot record. */
  messageId: unknown;
  queue: string;
  organizationId?: string | null;
};

/**
 * "in-flight": another run of this message committed its record and has not finished
 * sending. Only a pending run can see it (ADR-0108).
 */
export type IdempotencyOutcome = "processed" | "duplicate" | "in-flight";

export type RunOnceOptions = {
  /**
   * Records the message as pending: its run commits, then sends, then calls `complete`.
   * A copy that finds a pending record younger than the adapter's bound reads
   * "in-flight"; one older than it takes the sender for dead and runs `work` again
   * (ADR-0108). Use it through `runOnceThenSend`.
   */
  pending?: boolean;
};

export interface MessageIdempotencyPort {
  /**
   * Records the message as processed and runs `work` in one transaction: both commit or
   * both roll back (ADR-0007). A message already recorded skips `work` and resolves
   * "duplicate", which the consumer acks; with `pending`, see `RunOnceOptions`.
   *
   * Only database writes made through `tx` are covered. Other side effects (cache,
   * notifications) belong after this resolves "processed".
   */
  runOnce(
    key: IdempotencyKey,
    work: (tx: PersistenceTransaction) => Promise<void>,
    options?: RunOnceOptions,
  ): Promise<IdempotencyOutcome>;

  /**
   * Marks a pending record complete, once its send has gone out: a copy then reads it as
   * a duplicate (ADR-0108). Use it through `runOnceThenSend`.
   */
  complete(key: IdempotencyKey): Promise<void>;

  /**
   * Forgets a message recorded as processed, so a delivery of it runs again. For a job
   * that records itself, commits, then sends: when that send fails, the next delivery
   * must still be sent (ADR-0105, ADR-0108). Use it through `runOnceThenSend`, never
   * after work whose writes must not run twice.
   */
  release(key: IdempotencyKey): Promise<void>;
}
