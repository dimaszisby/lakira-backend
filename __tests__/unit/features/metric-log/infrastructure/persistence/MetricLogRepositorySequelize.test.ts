import { jest } from "@jest/globals";
import { MetricLogRepositorySequelize } from "@/features/metric-log/infrastructure/persistence/repositories/MetricLogRepositorySequelize.js";
import { MetricLog } from "@/features/metric-log/domain/entities/MetricLog.js";
import { models } from "@/infrastructure/db/models.js";

const TEST_ORG_ID = "org-test-id";

const makeInstance = () => {
  const row = {
    id: "log-1",
    metricId: "metric-1",
    logValue: 10,
    type: "manual",
    loggedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  return {
    ...row,
    reload: jest.fn(),
    update: jest.fn(),
  };
};

describe("MetricLogRepositorySequelize", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("checks timestamp existence", async () => {
    const countSpy = jest
      .spyOn(models.MetricLog, "count")
      .mockResolvedValue(1 as any);
    const repo = new MetricLogRepositorySequelize();

    const exists = await repo.existsAtTimestamp(
      TEST_ORG_ID,
      "metric-1",
      new Date(),
    );

    expect(exists).toBe(true);
    expect(countSpy).toHaveBeenCalled();
  });

  it("creates log and maps domain", async () => {
    const instance = makeInstance();
    const createSpy = jest
      .spyOn(models.MetricLog, "create")
      .mockResolvedValue(instance as any);
    const repo = new MetricLogRepositorySequelize();

    const result = await repo.create({
      metricId: "metric-1",
      organizationId: "org-1",
      logValue: 10,
      type: "manual",
      loggedAt: new Date(),
    });

    expect(createSpy).toHaveBeenCalled();
    expect(instance.reload).toHaveBeenCalled();
    expect(result.metricId).toBe("metric-1");
  });

  it("saves updates", async () => {
    const instance = makeInstance();
    jest
      .spyOn(models.MetricLog, "update")
      .mockResolvedValue([1, [instance]] as any);
    const repo = new MetricLogRepositorySequelize();

    const domain = MetricLog.fromPersistence({
      id: "log-1",
      metricId: "metric-1",
      logValue: 5,
      type: "manual",
      loggedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const saved = await repo.save(TEST_ORG_ID, domain, "tx");
    expect(saved.metricId).toBe("metric-1");
  });
});
