import { jest } from "@jest/globals";
import {
  ConflictError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { CreateMetricSettings } from "@/features/metric-settings/application/use-cases/CreateMetricSettings.js";
import { MetricSettingsRepository } from "@/features/metric-settings/domain/repositories/MetricSettingsRepository.js";
import { CacheInvalidationPort } from "@/features/metric-settings/application/ports/CacheInvalidationPort.js";
import type { MetricAccessPort } from "@/features/public/metric-settings/application/ports/MetricAccessPort.js";
import { buildMetricSettings } from "../../../factories/metric-settings.js";

type RepoMock = jest.Mocked<MetricSettingsRepository>;
type CacheMock = jest.Mocked<CacheInvalidationPort>;
type AccessMock = jest.Mocked<MetricAccessPort>;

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

  const metricAccess: AccessMock = {
    ensureMetricOwnership: jest.fn(),
  };

  const sut = new CreateMetricSettings(repo, cache, metricAccess);
  return { sut, repo, cache, metricAccess };
};

describe("CreateMetricSettings", () => {
  it("throws when user is not authenticated", async () => {
    const { sut, repo } = setup();
    await expect(
      sut.execute({
        userId: "",
        organizationId: "org-1",
        metricId: "metric-1",
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    expect(repo.findByMetricId).not.toHaveBeenCalled();
  });

  it("throws when settings already exist for metric", async () => {
    const { sut, repo, metricAccess } = setup();
    repo.findByMetricId.mockResolvedValue(buildMetricSettings());
    metricAccess.ensureMetricOwnership.mockResolvedValue();

    await expect(
      sut.execute({
        userId: "user-1",
        organizationId: "org-1",
        metricId: "metric-1",
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(repo.create).not.toHaveBeenCalled();
    expect(metricAccess.ensureMetricOwnership).toHaveBeenCalledWith(
      "user-1",
      "org-1",
      "metric-1",
    );
  });

  it("creates settings with defaults and invalidates cache", async () => {
    const { sut, repo, cache, metricAccess } = setup();
    const created = buildMetricSettings({
      id: "settings-123",
      metricId: "metric-99",
    });

    metricAccess.ensureMetricOwnership.mockResolvedValue();
    repo.findByMetricId.mockResolvedValue(null);
    repo.create.mockResolvedValue(created);
    cache.invalidate.mockResolvedValue();

    const result = await sut.execute({
      userId: "user-123",
      organizationId: "org-1",
      metricId: "metric-99",
    });

    expect(result).toBe(created);
    expect(repo.create).toHaveBeenCalledWith({
      metricId: "metric-99",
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

    expect(cache.invalidate).toHaveBeenCalledWith(
      "user-123",
      "org-1",
      "metric-99",
      "settings-123",
    );
    expect(metricAccess.ensureMetricOwnership).toHaveBeenCalledWith(
      "user-123",
      "org-1",
      "metric-99",
    );
  });

  // #391 Q42 (ADR-0133): the request schema fills a threshold of 80 in, alerts on or off.
  it("stores no threshold with alerts off, and the default one with alerts on", async () => {
    const { sut, repo } = setup();
    repo.findByMetricId.mockResolvedValue(null);
    repo.create.mockResolvedValue(buildMetricSettings());
    const input = { userId: "u", organizationId: "o", metricId: "m" };

    await sut.execute({ ...input, alertThresholds: 80 });
    await sut.execute({ ...input, alertEnabled: true, alertThresholds: null });

    expect(repo.create.mock.calls.map(([row]) => row)).toEqual([
      expect.objectContaining({ alertEnabled: false, alertThresholds: null }),
      expect.objectContaining({ alertEnabled: true, alertThresholds: 80 }),
    ]);
  });
});
