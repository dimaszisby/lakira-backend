import { jest } from "@jest/globals";
import {
  ConflictError,
  NotFoundError,
} from "@/shared/domain/errors/DomainError.js";
import { CreateMetric } from "@/features/metric/application/use-cases/CreateMetric.js";
import { MetricRepository } from "@/features/metric/domain/repositories/MetricRepository.js";
import { Metric } from "@/features/metric/domain/entities/Metric.js";
import { MetricSettingsPort } from "@/features/metric/application/ports/MetricSettingsPort.js";
import type { ClearMetricCaches } from "@/features/metric/application/clear-metric-caches.js";
import { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

type RepoMock = jest.Mocked<MetricRepository>;
type SettingsMock = jest.Mocked<MetricSettingsPort>;
type CachesMock = jest.Mocked<ClearMetricCaches>;
type TxMock = jest.Mocked<TransactionPort>;

const makeMetric = () =>
  Metric.fromPersistence({
    id: "metric-1",
    userId: "user-1",
    name: "Steps",
    defaultUnit: "steps",
    isPublic: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    categoryId: null,
    originalMetricId: null,
    description: null,
    deletedAt: null,
  });

const build = () => {
  const repo = {
    existsByName: jest.fn(),
    lockCategory: jest.fn(),
    create: jest.fn(),
  } as unknown as RepoMock;
  const settings = {
    createDefault: jest.fn(),
  } as unknown as SettingsMock;
  const caches = { created: jest.fn() } as unknown as CachesMock;
  const tx = {
    runInTransaction: jest.fn(),
  } as unknown as TxMock;

  const sut = new CreateMetric(repo, settings, caches, tx);
  return { sut, repo, settings, caches, tx };
};

describe("CreateMetric use case", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("creates the metric and its settings in a transaction, then clears the cache", async () => {
    const { sut, repo, settings, caches, tx } = build();
    const metric = makeMetric();
    const fakeTx = Symbol("tx");

    repo.existsByName.mockResolvedValue(false);
    repo.lockCategory.mockResolvedValue(true);
    repo.create.mockResolvedValue(metric);
    settings.createDefault.mockResolvedValue();
    caches.created.mockResolvedValue();
    tx.runInTransaction.mockImplementation(async (fn) => fn(fakeTx));

    const result = await sut.execute({
      userId: "user-1",
      organizationId: "org-1",
      categoryId: "cat-1",
      originalMetricId: null,
      name: "Steps",
      description: "desc",
      defaultUnit: "steps",
      isPublic: true,
    });

    expect(result).toBe(metric);
    expect(repo.existsByName).toHaveBeenCalledWith("user-1", "org-1", "Steps");
    expect(repo.lockCategory).toHaveBeenCalledWith(
      "user-1",
      "org-1",
      "cat-1",
      fakeTx,
    );
    expect(repo.create).toHaveBeenCalledWith(
      {
        userId: "user-1",
        organizationId: "org-1",
        categoryId: "cat-1",
        originalMetricId: null,
        name: "Steps",
        description: "desc",
        defaultUnit: "steps",
        isPublic: true,
      },
      fakeTx,
    );
    expect(settings.createDefault).toHaveBeenCalledWith(
      metric.id,
      "org-1",
      fakeTx,
    );
    expect(caches.created).toHaveBeenCalledWith(
      { userId: "user-1", organizationId: "org-1" },
      [metric],
    );
  });

  it("throws when name already exists", async () => {
    const { sut, repo, tx } = build();
    repo.existsByName.mockResolvedValue(true);
    tx.runInTransaction.mockImplementation(async (fn) => fn(Symbol("tx")));

    await expect(
      sut.execute({
        userId: "user-1",
        organizationId: "org-1",
        name: "Steps",
        defaultUnit: "steps",
        isPublic: true,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(repo.create).not.toHaveBeenCalled();
  });

  it("validates category ownership when provided", async () => {
    const { sut, repo, tx } = build();
    repo.existsByName.mockResolvedValue(false);
    repo.lockCategory.mockResolvedValue(false);
    tx.runInTransaction.mockImplementation(async (fn) => fn(Symbol("tx")));

    await expect(
      sut.execute({
        userId: "user-1",
        organizationId: "org-1",
        categoryId: "cat-1",
        name: "Steps",
        defaultUnit: "steps",
        isPublic: false,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(repo.create).not.toHaveBeenCalled();
  });

  // #433 J61: a cache clear inside the transaction held a pooled connection for
  // as long as Redis hung, and a reader between the clear and the commit cached
  // the list without the new metric.
  it("clears the cache only once the transaction has committed", async () => {
    const { sut, repo, settings, caches, tx } = build();
    const order: string[] = [];
    repo.existsByName.mockResolvedValue(false);
    repo.create.mockResolvedValue(makeMetric());
    settings.createDefault.mockResolvedValue();
    caches.created.mockImplementation(async () => {
      order.push("clear");
    });
    tx.runInTransaction.mockImplementation(async (fn) => {
      const result = await fn(Symbol("tx"));
      order.push("commit");
      return result;
    });

    await sut.execute({
      userId: "user-1",
      organizationId: "org-1",
      categoryId: null,
      originalMetricId: null,
      name: "Steps",
      description: null,
      defaultUnit: "steps",
      isPublic: true,
    });

    expect(order).toEqual(["commit", "clear"]);
  });

  it("clears nothing when the transaction rolls back", async () => {
    const { sut, repo, settings, caches, tx } = build();
    repo.existsByName.mockResolvedValue(false);
    repo.create.mockResolvedValue(makeMetric());
    settings.createDefault.mockRejectedValue(new Error("insert failed"));
    tx.runInTransaction.mockImplementation(async (fn) => fn(Symbol("tx")));

    await expect(
      sut.execute({
        userId: "user-1",
        organizationId: "org-1",
        categoryId: null,
        originalMetricId: null,
        name: "Steps",
        description: null,
        defaultUnit: "steps",
        isPublic: true,
      }),
    ).rejects.toThrow("insert failed");

    expect(caches.created).not.toHaveBeenCalled();
  });
});
