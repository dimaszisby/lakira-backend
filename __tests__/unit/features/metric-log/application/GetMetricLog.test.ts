import { describe, it, expect, jest } from "@jest/globals";
import { GetMetricLog } from "@/features/metric-log/application/queries/GetMetricLog.js";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";

// Jest compares two errors by message alone, so the class is named too.
const notFound = (message: string) => ({
  constructor: NotFoundError,
  message,
});

const build = (log: { id: string; metricId: string } | null) => {
  const findById = jest.fn(async (..._args: unknown[]) => log);
  return { findById, query: new GetMetricLog({ findById } as never) };
};
const input = {
  userId: "user-1",
  organizationId: "org-1",
  logId: "log-1",
  metricId: "metric-1",
};

// #424 K43: the handler compared the log's metric itself, so the rule was HTTP's.
describe("GetMetricLog", () => {
  it("returns the metric's log", async () => {
    const log = { id: "log-1", metricId: "metric-1" };
    const { query, findById } = build(log);

    await expect(query.execute(input)).resolves.toBe(log);
    expect(findById).toHaveBeenCalledWith("user-1", "org-1", "log-1");
  });

  it.each([
    ["no such log", null, "Log not found"],
    [
      "another metric's log",
      { id: "log-1", metricId: "metric-2" },
      "Log not found for the specified metric",
    ],
  ])("refuses %s", async (_label, log, message) => {
    await expect(build(log).query.execute(input)).rejects.toMatchObject(
      notFound(message),
    );
  });
});
