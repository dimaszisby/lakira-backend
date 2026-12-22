import { redisClient } from "@/utils/redis-client.js";

/**
 * Connects the shared client if nothing has, and waits until it answers. The
 * client queues nothing while it connects (ADR-0121), so a command sent right
 * after import, before it is ready, fails at once instead of waiting.
 */
export const redisReady = async (): Promise<void> => {
  if (!redisClient.isOpen) await redisClient.connect();
  if (!redisClient.isReady) {
    await new Promise<void>((resolve) =>
      redisClient.once("ready", () => resolve()),
    );
  }
};
