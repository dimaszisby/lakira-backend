import { jest } from "@jest/globals";
import { createDummyLogs } from "@/features/metric-log/application/create-dummy-logs.js";
import { MAX_DUMMY_METRIC_LOGS } from "@/features/metric-log/application/use-cases/GenerateDummyMetricLogs.js";
import type { MetricLogRepository } from "@/features/metric-log/domain/repositories/MetricLogRepository.js";

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const timesOf = async (count: number): Promise<number[]> => {
  const create = jest.fn<MetricLogRepository["create"]>();
  await createDummyLogs(
    { create } as unknown as MetricLogRepository,
    { metricId: "metric-1", organizationId: "org-1", count },
    {} as never,
  );
  return create.mock.calls.map(([log]) => (log.loggedAt as Date).getTime());
};

describe("createDummyLogs", () => {
  // The clock stands still: every log of the batch is written in the same millisecond.
  beforeEach(() => {
    jest.spyOn(Date, "now").mockReturnValue(NOW);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // #575: a metric holds one log per time, so a time given twice lost the whole batch.
  it.each([
    ["the lowest", 0],
    ["the highest", 1 - Number.EPSILON],
  ])(
    "gives each log of the largest batch its own time when every draw is %s",
    async (_name, draw) => {
      jest.spyOn(Math, "random").mockReturnValue(draw);

      const times = await timesOf(MAX_DUMMY_METRIC_LOGS);

      expect(new Set(times).size).toBe(MAX_DUMMY_METRIC_LOGS);
    },
  );

  it.each([1, 7, MAX_DUMMY_METRIC_LOGS])(
    "keeps a batch of %i within the last 30 days",
    async (count) => {
      const times = await timesOf(count);

      expect(times).toHaveLength(count);
      expect(Math.max(...times)).toBeLessThanOrEqual(NOW);
      expect(Math.min(...times)).toBeGreaterThan(NOW - 30 * DAY_MS);
    },
  );
});
