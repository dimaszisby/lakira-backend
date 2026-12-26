import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import { MetricAccessSequelize } from "@/features/metric/infrastructure/providers/MetricAccessSequelize.js";

// Replace Sequelize models with jest.fn() so we can deterministically drive findOne responses per test.
jest.mock("@/infrastructure/db/models.js", () => ({
  models: {
    Metric: { findOne: jest.fn() },
  },
}));

type FindOneFn = (criteria?: unknown) => Promise<any>;

const {
  models: {
    Metric: { findOne: metricFindOne },
  },
} = jest.requireMock("@/infrastructure/db/models.js") as {
  models: {
    Metric: { findOne: jest.MockedFunction<FindOneFn> };
  };
};

const TEST_ORG_ID = "org-test-id";

// Moved from src/utils/db-helper.ts with the rule (#375 Z44).
describe("MetricAccessSequelize", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("ensureMetricOwnership", () => {
    it("throws when userId is missing", async () => {
      await expect(
        new MetricAccessSequelize().ensureMetricOwnership(
          "",
          TEST_ORG_ID,
          "metric-1",
        ),
      ).rejects.toMatchObject({
        message: "User not authenticated",
        kind: "unauthorized",
      });
      expect(metricFindOne).not.toHaveBeenCalled();
    });

    // ADR-0140: another user's metric is not found, and the query is what says so.
    // `metric-of-a-colleague.test.ts` proves it on every route.
    it("looks the metric up by its owner, and refuses one it does not find", async () => {
      metricFindOne.mockResolvedValueOnce(null);

      await expect(
        new MetricAccessSequelize().ensureMetricOwnership(
          "user-1",
          TEST_ORG_ID,
          "metric-1",
        ),
      ).rejects.toMatchObject({
        message: "Metric not found",
        kind: "not_found",
      });
      expect(metricFindOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "metric-1",
            userId: "user-1",
            organizationId: TEST_ORG_ID,
          },
        }),
      );
    });

    it("accepts the caller's own", async () => {
      metricFindOne.mockResolvedValueOnce({ id: "metric-1" });

      await expect(
        new MetricAccessSequelize().ensureMetricOwnership(
          "user-1",
          TEST_ORG_ID,
          "metric-1",
        ),
      ).resolves.toBeUndefined();
    });
  });
});
