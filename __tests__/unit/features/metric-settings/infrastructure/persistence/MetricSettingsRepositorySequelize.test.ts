import { jest } from "@jest/globals";
import { MetricSettingsRepositorySequelize } from "@/features/metric-settings/infrastructure/persistence/MetricSettingsRepositorySequelize.js";
import { models } from "@/infrastructure/db/models.js";
import {
  ConflictError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import { buildMetricSettings } from "../../../../factories/metric-settings.js";
import { UniqueConstraintError, ValidationErrorItem } from "sequelize";
import { defaultMetricSettings } from "@/features/metric-settings/domain/default-settings.js";

const TEST_ORG_ID = "org-test-id";

const repo = new MetricSettingsRepositorySequelize();

type AsyncFn<T = any> = (...args: any[]) => Promise<T>;
type AsyncMock<T = any> = jest.MockedFunction<AsyncFn<T>>;

type MetricSettingsModelMock = {
  create: AsyncMock;
  findOne: AsyncMock;
  findByPk: AsyncMock;
  update: AsyncMock;
  destroy: AsyncMock;
  findAll: AsyncMock;
  count: AsyncMock;
};

const makeAsyncMock = <T = any>() => jest.fn<AsyncFn<T>>();

const originalModel = models.MetricSettings;
const metricSettingsModel: MetricSettingsModelMock = {
  create: makeAsyncMock(),
  findOne: makeAsyncMock(),
  findByPk: makeAsyncMock(),
  update: makeAsyncMock(),
  destroy: makeAsyncMock(),
  findAll: makeAsyncMock(),
  count: makeAsyncMock(),
};

beforeAll(() => {
  (models as any).MetricSettings = metricSettingsModel;
});

afterAll(() => {
  (models as any).MetricSettings = originalModel;
});

const makeUniqueConstraintError = () => {
  const item = new ValidationErrorItem(
    "metric_id duplicate",
    "unique violation",
    "metric_id",
    "metric_id",
    null as any,
    "unique",
    "fn",
    [],
  );
  return new UniqueConstraintError({ errors: [item] });
};

describe("MetricSettingsRepositorySequelize", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    Object.values(metricSettingsModel).forEach((mock) => mock.mockReset());
  });

  describe("create", () => {
    it("creates settings and reads them back", async () => {
      const created: any = {
        reload: makeAsyncMock().mockResolvedValue(undefined),
        id: "settings-1",
        metricId: "metric-1",
        isActive: true,
        goalEnabled: false,
        goalType: null,
        goalValue: null,
        timeFrameEnabled: false,
        startDate: null,
        deadlineDate: null,
        alertEnabled: false,
        alertThresholds: null,
        isAchieved: false,
        displayOptions: {
          showOnDashboard: true,
          priority: 1,
          chartType: "line",
          color: "#E897A3",
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        metric: { id: "metric-1", userId: "user-1" },
      };
      metricSettingsModel.create.mockResolvedValue(created);

      const result = await repo.create({
        metricId: "metric-1",
        organizationId: "org-1",
        isActive: true,
        goalEnabled: false,
        goalType: null,
        goalValue: null,
        timeFrameEnabled: false,
        startDate: null,
        deadlineDate: null,
        alertEnabled: false,
        alertThresholds: null,
        isAchieved: false,
        displayOptions: {
          showOnDashboard: true,
          priority: 1,
          chartType: "line",
          color: "#E897A3",
        },
      });

      expect(metricSettingsModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ metricId: "metric-1" }),
        { transaction: undefined },
      );
      // Reads back what the database set, and no longer joins the metric (#320 N11).
      expect(created.reload).toHaveBeenCalledWith({ transaction: undefined });
      expect(result).toMatchObject({ id: "settings-1", metricId: "metric-1" });
    });

    // #320 Y44: a new metric's row is created in the metric's own transaction.
    it("creates and reads back in the transaction it is handed", async () => {
      const created: any = {
        reload: makeAsyncMock().mockResolvedValue(undefined),
        id: "settings-3",
        metricId: "metric-3",
        displayOptions: null,
      };
      metricSettingsModel.create.mockResolvedValue(created);
      const tx = { id: "tx-1" } as any;

      await repo.create(defaultMetricSettings("metric-3", "org-1"), tx);

      expect(metricSettingsModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          metricId: "metric-3",
          alertThresholds: null,
        }),
        { transaction: tx },
      );
      expect(created.reload).toHaveBeenCalledWith({ transaction: tx });
    });

    it("maps unique constraint to a ConflictError", async () => {
      metricSettingsModel.create.mockRejectedValue(makeUniqueConstraintError());

      await expect(
        repo.create({
          metricId: "metric-2",
          organizationId: "org-1",
          isActive: true,
          goalEnabled: false,
          goalType: null,
          goalValue: null,
          timeFrameEnabled: false,
          startDate: null,
          deadlineDate: null,
          alertEnabled: false,
          alertThresholds: null,
          isAchieved: false,
          displayOptions: {
            showOnDashboard: true,
            priority: 1,
            chartType: "line",
            color: "#E897A3",
          },
        }),
      ).rejects.toBeInstanceOf(ConflictError);
    });
  });

  describe("findById", () => {
    it("returns entity when owner matches", async () => {
      const entity = buildMetricSettings({ id: "settings-9" });
      metricSettingsModel.findOne.mockResolvedValue({
        ...entity.snapshot(),
        metric: { id: "metric-1", userId: "user-1" },
      });

      const result = await repo.findById("user-1", TEST_ORG_ID, "settings-9");
      expect(result?.id).toBe("settings-9");
    });

    it("returns null when owner does not match", async () => {
      metricSettingsModel.findOne.mockResolvedValue(null);

      const result = await repo.findById("user-1", TEST_ORG_ID, "settings-9");
      expect(result).toBeNull();
    });
  });

  describe("save", () => {
    it("throws when row missing", async () => {
      metricSettingsModel.update.mockResolvedValue([0]);
      const entity = buildMetricSettings();

      await expect(repo.save(TEST_ORG_ID, entity, "tx")).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });

    it("updates persistence row and returns reloaded entity", async () => {
      const entity = buildMetricSettings({
        id: "settings-10",
        metricId: "metric-1",
      });
      const row: any = {
        ...entity.snapshot(),
        metric: { id: "metric-1", userId: "user-1" },
      };
      metricSettingsModel.update.mockResolvedValue([1]);
      metricSettingsModel.findOne.mockResolvedValue(row);

      const result = await repo.save(TEST_ORG_ID, entity, "tx");

      expect(metricSettingsModel.update).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: entity.snapshot().isActive }),
        expect.objectContaining({
          where: { id: "settings-10", organizationId: TEST_ORG_ID },
          transaction: "tx",
        }),
      );
      expect(result.id).toBe("settings-10");
    });
  });

  describe("delete", () => {
    it("invokes destroy with id", async () => {
      metricSettingsModel.destroy.mockResolvedValue(1);
      await repo.delete(
        TEST_ORG_ID,
        buildMetricSettings({ id: "settings-12" }),
      );
      expect(metricSettingsModel.destroy).toHaveBeenCalledWith({
        where: { id: "settings-12", organizationId: TEST_ORG_ID },
      });
    });
  });

  describe("findByMetricId", () => {
    it("returns entity when found", async () => {
      const entity = buildMetricSettings({ metricId: "metric-xyz" });
      metricSettingsModel.findOne.mockResolvedValue({
        ...entity.snapshot(),
        metric: { id: "metric-xyz", userId: "user-1" },
      });
      const result = await repo.findByMetricId(TEST_ORG_ID, "metric-xyz");
      expect(result?.metricId).toBe("metric-xyz");
    });
  });

  describe("listByCursor", () => {
    it("returns paginated items and nextCursor", async () => {
      const item = {
        ...buildMetricSettings({ id: "settings-11" }).snapshot(),
        metric: { id: "metric-1", userId: "user-1" },
      };
      metricSettingsModel.findAll.mockResolvedValue([item, item, item]);
      metricSettingsModel.count.mockResolvedValue(5);

      const result = await repo.listByCursor({
        userId: "user-1",
        organizationId: TEST_ORG_ID,
        limit: 1,
        sort: "-createdAt",
        includeTotal: true,
      });

      expect(metricSettingsModel.findAll).toHaveBeenCalled();
      expect(result.items).toHaveLength(1);
      expect(result.nextCursor).toBeDefined();
      expect(result.totalCount).toBe(5);
    });
  });
});
