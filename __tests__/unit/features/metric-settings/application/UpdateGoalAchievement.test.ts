import { jest } from "@jest/globals";
import {
  NotFoundError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { UpdateGoalAchievement } from "@/features/metric-settings/application/use-cases/UpdateGoalAchievement.js";
import { MetricSettingsRepository } from "@/features/metric-settings/domain/repositories/MetricSettingsRepository.js";
import { CacheInvalidationPort } from "@/features/metric-settings/application/ports/CacheInvalidationPort.js";
import { buildMetricSettings } from "../../../factories/metric-settings.js";

type RepoMock = jest.Mocked<MetricSettingsRepository>;
type CacheMock = jest.Mocked<CacheInvalidationPort>;

const TEST_ORG_ID = "org-test-id";
const TX = "tx";

const setup = () => {
  const repo: RepoMock = {
    create: jest.fn(),
    createMany: jest.fn<MetricSettingsRepository["createMany"]>(),
    findByMetricId: jest.fn(),
    findById: jest.fn(),
    findByIdForUpdate: jest.fn<MetricSettingsRepository["findByIdForUpdate"]>(),
    save: jest.fn(),
    delete: jest.fn(),
    listByCursor: jest.fn(),
  };

  const cache: CacheMock = {
    invalidate: jest.fn(),
  };

  const steps: string[] = [];
  const transactions = {
    runInTransaction: async <T>(work: (tx: unknown) => Promise<T>) => {
      const result = await work(TX);
      steps.push("commit");
      return result;
    },
  };
  cache.invalidate.mockImplementation(async () => {
    steps.push("clear");
  });
  const sut = new UpdateGoalAchievement(repo, cache, transactions);
  return { sut, repo, cache, steps };
};

describe("UpdateGoalAchievement", () => {
  it("requires authenticated user", async () => {
    const { sut } = setup();
    await expect(
      sut.execute({
        userId: "",
        organizationId: TEST_ORG_ID,
        settingsId: "settings-1",
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("throws when settings cannot be found", async () => {
    const { sut, repo } = setup();
    repo.findByIdForUpdate.mockResolvedValue(null);

    await expect(
      sut.execute({
        userId: "user-1",
        organizationId: TEST_ORG_ID,
        settingsId: "settings-1",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("marks goal achieved, saves, and invalidates cache", async () => {
    const { sut, repo, cache, steps } = setup();
    const entity = buildMetricSettings({
      id: "settings-12",
      metricId: "metric-45",
      goalEnabled: true,
      goalType: "cumulative",
      goalValue: 10,
      isAchieved: false,
    });
    const markSpy = jest.spyOn(entity, "markAchieved");
    repo.findByIdForUpdate.mockResolvedValue(entity);
    repo.save.mockResolvedValue(entity);

    const result = await sut.execute({
      userId: "user-2",
      organizationId: TEST_ORG_ID,
      settingsId: "settings-12",
    });

    expect(markSpy).toHaveBeenCalled();
    // Read and written under one lock, and the cache cleared once it is let go (ADR-0157).
    expect(repo.findByIdForUpdate).toHaveBeenCalledWith(
      "user-2",
      TEST_ORG_ID,
      "settings-12",
      TX,
    );
    expect(repo.save).toHaveBeenCalledWith(TEST_ORG_ID, entity, TX);
    expect(steps).toEqual(["commit", "clear"]);
    expect(cache.invalidate).toHaveBeenCalledWith(
      "user-2",
      TEST_ORG_ID,
      "metric-45",
      "settings-12",
    );
    expect(result).toBe(entity);
  });
});
