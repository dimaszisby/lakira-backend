import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import {
  logCacheInvalidation,
  logCacheInvalidationError,
} from "@/shared/cache/logging.js";

// Mock the Winston logger so these tests only assert payloads rather than emitting real logs.
jest.mock("@/utils/logger.js", () => ({
  debug: jest.fn(),
  error: jest.fn(),
}));

const loggerMock = jest.requireMock("@/utils/logger.js") as {
  debug: jest.Mock;
  error: jest.Mock;
};

describe("shared/cache/logging", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("logs cache invalidation context", () => {
    logCacheInvalidation("metric-cache", { userId: "user-1", metricId: "m-1" });

    expect(loggerMock.debug).toHaveBeenCalledWith("[CACHE] invalidate", {
      scope: "metric-cache",
      userId: "user-1",
      metricId: "m-1",
    });
  });

  // #317 Y4: the error goes to the logger as the object, which reduces it to
  // its allowlist and masks a database error's quoted values (ADR-0059). Its
  // message as a string, and its stack, skipped that.
  it("hands the logger the error itself, with no message string or stack", () => {
    const err = new Error('duplicate key value violates "x@example.com"');

    logCacheInvalidationError("metric-cache", err, {
      userId: "user-1",
    });

    expect(loggerMock.error).toHaveBeenCalledWith("[CACHE] invalidate failed", {
      scope: "metric-cache",
      error: err,
      userId: "user-1",
    });
  });

  it("keeps its scope and error when the context names the same keys", () => {
    const err = new Error("boom");

    logCacheInvalidationError("metric-cache", err, {
      scope: "spoofed",
      error: "spoofed",
    });

    expect(loggerMock.error).toHaveBeenCalledWith("[CACHE] invalidate failed", {
      scope: "metric-cache",
      error: err,
    });
  });

  it("logs invalidation errors with primitive payloads without stack traces", () => {
    logCacheInvalidationError("metric-cache", "boom");

    expect(loggerMock.error).toHaveBeenCalledWith("[CACHE] invalidate failed", {
      scope: "metric-cache",
      error: "boom",
    });
  });
});
