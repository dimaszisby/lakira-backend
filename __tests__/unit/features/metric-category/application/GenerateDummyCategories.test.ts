import { jest } from "@jest/globals";
import { GenerateDummyCategories } from "@/features/metric-category/application/use-cases/GenerateDummyCategories.js";
import {
  MetricCategory,
  MetricCategoryProps,
} from "@/features/metric-category/domain/entities/MetricCategory.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { METRIC_CATEGORY_CURSOR_NAMESPACE_ALL } from "@/features/metric-category/application/cache.constants.js";

const buildCategory = (overrides: Partial<MetricCategoryProps> = {}) =>
  MetricCategory.fromPersistence({
    id: overrides.id ?? "category-id",
    userId: overrides.userId ?? "user-1",
    name: overrides.name ?? "Wellness",
    color: overrides.color ?? "#fff000",
    icon: overrides.icon ?? "🔥",
    createdAt: overrides.createdAt ?? new Date(),
    updatedAt: overrides.updatedAt ?? new Date(),
    metricCount: overrides.metricCount ?? 0,
    deletedAt: overrides.deletedAt ?? null,
  });

describe("GenerateDummyCategories use-case", () => {
  const userId = "user-1";
  const TX = { id: "tx" } as unknown as PersistenceTransaction;

  const makeDeps = () => {
    const events: string[] = [];
    const tx: TransactionPort = {
      runInTransaction: async (fn) => {
        events.push("begin");
        const result = await fn(TX);
        events.push("commit");
        return result;
      },
    };
    const repo = {
      create:
        jest.fn<
          (
            userId: string,
            organizationId: string,
            data: { name: string; color?: string; icon?: string },
            tx?: PersistenceTransaction,
          ) => Promise<MetricCategory>
        >(),
    };
    const cache = {
      get: jest.fn(),
      set: jest.fn(),
      delByPattern: jest.fn<(pattern: string) => Promise<void>>(async () => {
        events.push("clear");
      }),
      isEnabled: jest.fn<() => boolean>(() => true),
    };
    const factory = {
      generate: jest.fn<() => { name: string; color: string; icon: string }>(),
    };
    return { repo, cache, factory, tx, events };
  };

  it("creates the requested number of categories and invalidates cache", async () => {
    const { repo, cache, factory, tx, events } = makeDeps();
    factory.generate
      .mockReturnValueOnce({ name: "Health", color: "#111111", icon: "💪" })
      .mockReturnValueOnce({
        name: "Mindfulness",
        color: "#222222",
        icon: "🧘",
      });
    repo.create
      .mockResolvedValueOnce(buildCategory({ id: "cat-1", name: "Health" }))
      .mockResolvedValueOnce(
        buildCategory({ id: "cat-2", name: "Mindfulness" }),
      );

    const useCase = new GenerateDummyCategories(
      repo as any,
      cache as any,
      factory as any,
      tx,
    );

    const result = await useCase.execute({
      userId,
      organizationId: "org-1",
      count: 2,
    });

    expect(result).toHaveLength(2);
    expect(repo.create).toHaveBeenNthCalledWith(
      1,
      userId,
      "org-1",
      { name: "Health", color: "#111111", icon: "💪" },
      TX,
    );
    expect(repo.create).toHaveBeenNthCalledWith(
      2,
      userId,
      "org-1",
      { name: "Mindfulness", color: "#222222", icon: "🧘" },
      TX,
    );
    // One transaction for the batch, and the clear after it commits (#391 Q48, ADR-0123).
    expect(events).toEqual(["begin", "commit", "clear"]);
    expect(cache.delByPattern).toHaveBeenCalledWith(
      `${METRIC_CATEGORY_CURSOR_NAMESPACE_ALL}:${userId}:org:org-1:*`,
    );
  });

  it("skips cache invalidation when cache is disabled", async () => {
    const { repo, cache, factory, tx } = makeDeps();
    cache.isEnabled.mockReturnValue(false);
    factory.generate.mockReturnValue({
      name: "Focus",
      color: "#333333",
      icon: "🎯",
    });
    repo.create.mockResolvedValue(
      buildCategory({ id: "cat-3", name: "Focus" }),
    );

    const useCase = new GenerateDummyCategories(
      repo as any,
      cache as any,
      factory as any,
      tx,
    );

    await useCase.execute({ userId, organizationId: "org-1", count: 1 });

    expect(cache.delByPattern).not.toHaveBeenCalled();
    expect(repo.create).toHaveBeenCalledTimes(1);
  });
});
