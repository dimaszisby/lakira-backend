import type { ChannelWrapper } from "amqp-connection-manager";
import type { Channel } from "amqplib";
import { MAX_RETRY_DELAY_MS } from "@/shared/infrastructure/queue/retryPolicy.js";
import {
  assertRetryTier,
  retryQueueFor,
} from "@/shared/infrastructure/queue/topology.js";

/**
 * For a consumer whose test expects no retry: `retryBaseDelayMs`. Every retry then waits the
 * longest delay there is, in one queue, so a retry is still there when the test looks.
 */
export const HELD_RETRY_MS = MAX_RETRY_DELAY_MS;

/** How many retries of `queue` wait, for a consumer given HELD_RETRY_MS. Deletes them. */
export const takeHeldRetries = async (
  inspector: ChannelWrapper,
  queue: string,
): Promise<number> => {
  await inspector.addSetup((ch: Channel) =>
    assertRetryTier(ch, queue, HELD_RETRY_MS),
  );
  const tier = retryQueueFor(queue, HELD_RETRY_MS);
  const { messageCount } = await inspector.checkQueue(tier);
  await inspector.purgeQueue(tier);
  return messageCount;
};
