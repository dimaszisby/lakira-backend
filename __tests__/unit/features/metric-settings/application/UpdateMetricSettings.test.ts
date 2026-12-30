import { jest } from "@jest/globals";
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import { UpdateMetricSettings } from "@/features/metric-settings/application/use-cases/UpdateMetricSettings.js";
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
  const sut = new UpdateMetricSettings(repo, cache, transactions);
  return { sut, repo, cache, steps };
};

describe("UpdateMetricSettings", () => {
  it("throws when user is missing", async () => {
    const { sut } = setup();
    await expect(
      sut.execute({
        userId: "",
        organizationId: TEST_ORG_ID,
        settingsId: "settings-1",
        changes: { goalEnabled: false },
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
        settingsId: "settings-unknown",
        changes: {},
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(repo.save).not.toHaveBeenCalled();
  });

  // #423 K27 (ADR-0138): it was ignored, so a request that named another metric answered 200.
  it("refuses another metric's id, and takes the settings' own in either case", async () => {
    const { sut, repo, cache } = setup();
    const entity = buildMetricSettings({
      id: "settings-7",
      metricId: "aaaaaaaa-0000-4000-8000-00000000000a",
    });
    repo.findByIdForUpdate.mockResolvedValue(entity);
    repo.save.mockResolvedValue(entity);
    const update = (metricId: string) =>
      sut.execute({
        userId: "user-1",
        organizationId: TEST_ORG_ID,
        settingsId: "settings-7",
        changes: {
          metricId,
          alertEnabled: false,
        },
      });

    await expect(
      update("bbbbbbbb-0000-4000-8000-00000000000b"),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(repo.save).not.toHaveBeenCalled();
    expect(cache.invalidate).not.toHaveBeenCalled();

    await update(entity.metricId);
    await update(entity.metricId.toUpperCase());
    expect(repo.save).toHaveBeenCalledTimes(2);
  });

  // dto-and-display-options-polish D-03 (audit T6): no request can carry isActive, and
  // execute never copied it, so the input does not admit it either.
  it("takes no isActive", async () => {
    const { sut, repo, cache } = setup();
    const entity = buildMetricSettings({ id: "settings-6", isActive: true });
    repo.findByIdForUpdate.mockResolvedValue(entity);
    repo.save.mockResolvedValue(entity);

    await sut.execute({
      userId: "user-1",
      organizationId: TEST_ORG_ID,
      settingsId: "settings-6",
      changes: {
        // @ts-expect-error isActive is not an update field
        isActive: false,
      },
    });

    expect(entity.snapshot().isActive).toBe(true);
  });

  it("updates settings, persists, and invalidates cache", async () => {
    const { sut, repo, cache, steps } = setup();
    const entity = buildMetricSettings({
      id: "settings-5",
      metricId: "metric-9",
    });
    const updateSpy = jest.spyOn(entity, "updateDetails");

    repo.findByIdForUpdate.mockResolvedValue(entity);
    repo.save.mockResolvedValue(entity);

    const startDateValue = new Date("2024-03-01T00:00:00.000Z");
    const deadlineValue = new Date("2024-04-01T00:00:00.000Z");
    const payload = {
      goalEnabled: true,
      goalType: "cumulative" as const,
      goalValue: 50,
      timeFrameEnabled: true,
      startDate: startDateValue,
      deadlineDate: deadlineValue,
      alertEnabled: true,
      alertThresholds: 75,
      displayOptions: {
        showOnDashboard: false,
        priority: 3,
        chartType: "bar",
        color: "#FF00FF",
      },
    };

    const result = await sut.execute({
      userId: "user-1",
      organizationId: TEST_ORG_ID,
      settingsId: "settings-5",
      changes: payload,
    });

    expect(updateSpy).toHaveBeenCalledWith({
      goalEnabled: true,
      goalType: "cumulative",
      goalValue: 50,
      timeFrameEnabled: true,
      startDate: startDateValue,
      deadlineDate: deadlineValue,
      alertEnabled: true,
      alertThresholds: 75,
      displayOptions: payload.displayOptions,
    });

    // Read and written under one lock, and the cache cleared once it is let go (ADR-0157).
    expect(repo.findByIdForUpdate).toHaveBeenCalledWith(
      "user-1",
      TEST_ORG_ID,
      "settings-5",
      TX,
    );
    expect(repo.save).toHaveBeenCalledWith(TEST_ORG_ID, entity, TX);
    expect(steps).toEqual(["commit", "clear"]);
    expect(cache.invalidate).toHaveBeenCalledWith(
      "user-1",
      TEST_ORG_ID,
      "metric-9",
      "settings-5",
    );
    expect(result).toBe(entity);
  });
});
