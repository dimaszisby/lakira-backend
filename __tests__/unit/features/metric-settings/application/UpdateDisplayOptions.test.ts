import { jest } from "@jest/globals";
import {
  NotFoundError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { UpdateDisplayOptions } from "@/features/metric-settings/application/use-cases/UpdateDisplayOptions.js";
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
  const sut = new UpdateDisplayOptions(repo, cache, transactions);
  return { sut, repo, cache, steps };
};

describe("UpdateDisplayOptions", () => {
  it("requires authenticated user", async () => {
    const { sut } = setup();
    await expect(
      sut.execute({
        userId: "",
        organizationId: TEST_ORG_ID,
        settingsId: "settings-1",
        displayOptions: {
          showOnDashboard: true,
          priority: 1,
          chartType: "line",
          color: "#000000",
        },
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("throws when settings missing", async () => {
    const { sut, repo } = setup();
    repo.findByIdForUpdate.mockResolvedValue(null);

    await expect(
      sut.execute({
        userId: "user-1",
        organizationId: TEST_ORG_ID,
        settingsId: "settings-1",
        displayOptions: {
          showOnDashboard: true,
          priority: null,
          chartType: null,
          color: null,
        },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(repo.save).not.toHaveBeenCalled();
  });

  it("updates display options, saves, and invalidates cache", async () => {
    const { sut, repo, cache, steps } = setup();
    const entity = buildMetricSettings({
      id: "settings-20",
      metricId: "metric-55",
    });
    const updateSpy = jest.spyOn(entity, "updateDisplayOptions");
    repo.findByIdForUpdate.mockResolvedValue(entity);
    repo.save.mockResolvedValue(entity);

    const result = await sut.execute({
      userId: "user-5",
      organizationId: TEST_ORG_ID,
      settingsId: "settings-20",
      displayOptions: {
        showOnDashboard: false,
        priority: 10,
        chartType: "bar",
        color: "#ABCDEF",
      },
    });

    expect(updateSpy).toHaveBeenCalledWith({
      showOnDashboard: false,
      priority: 10,
      chartType: "bar",
      color: "#ABCDEF",
    });
    // Read and written under one lock, and the cache cleared once it is let go (ADR-0157).
    expect(repo.findByIdForUpdate).toHaveBeenCalledWith(
      "user-5",
      TEST_ORG_ID,
      "settings-20",
      TX,
    );
    expect(repo.save).toHaveBeenCalledWith(TEST_ORG_ID, entity, TX);
    expect(steps).toEqual(["commit", "clear"]);
    expect(cache.invalidate).toHaveBeenCalledWith(
      "user-5",
      TEST_ORG_ID,
      "metric-55",
      "settings-20",
    );
    expect(result).toBe(entity);
  });
});
