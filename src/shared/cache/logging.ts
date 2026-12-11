import logger from "@/utils/logger.js";

type Context = Record<string, unknown> | undefined;

export const logCacheInvalidation = (scope: string, context?: Context) => {
  logger.debug("[CACHE] invalidate", { scope, ...(context ?? {}) });
};

export const logCacheInvalidationError = (
  scope: string,
  error: unknown,
  context?: Context,
) => {
  // The error itself, never its message or stack as text: the logger reduces
  // it to its allowlist and masks a database error's quoted values (ADR-0059,
  // #317 Y4). The stack repeated the message unmasked.
  // Context first, so a key named `scope` or `error` cannot replace these.
  logger.error("[CACHE] invalidate failed", {
    ...(context ?? {}),
    scope,
    error,
  });
};
