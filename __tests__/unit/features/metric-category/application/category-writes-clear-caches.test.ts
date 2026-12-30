import { describe, it, expect, jest } from "@jest/globals";
import { UpdateCategory } from "@/features/metric-category/application/use-cases/UpdateCategory.js";
import { DeleteCategory } from "@/features/metric-category/application/use-cases/DeleteCategory.js";
import { MetricCategory } from "@/features/metric-category/domain/entities/MetricCategory.js";
import {
  categoryEntryKey,
  categoryListPattern,
} from "@/features/metric-category/application/cache.constants.js";

// #424 K45. A metric's list item and its detail show its category, and only the category
// caches were cleared.
const USER = "user-1";
const ORG = "org-1";
const ID = "category-1";

const build = () => {
  const category = MetricCategory.fromPersistence({
    id: ID,
    userId: USER,
    name: "Planning",
    color: "#fff000",
    icon: "x",
    createdAt: new Date(),
    updatedAt: new Date(),
    metricCount: 0,
    deletedAt: null,
  });
  const order: string[] = [];
  let finish: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const clear = (what: string) =>
    jest.fn(async (..._args: unknown[]) => {
      order.push(what);
      await held;
    });
  const repo = {
    findById: jest.fn(async () => category),
    existsByName: jest.fn(async () => false),
    update: jest.fn(async () => {
      order.push("write");
      return category;
    }),
    delete: jest.fn(async () => {
      order.push("write");
    }),
  };
  const cache = {
    isEnabled: jest.fn(() => true),
    delByPattern: clear("lists"),
    delete: clear("entry"),
  };
  const metricCache = { invalidateAllMetrics: clear("metrics") };
  const categoryMetrics = {
    leaveCategory: jest.fn(async (..._args: unknown[]) => {
      order.push("metrics left");
    }),
  };
  const transactions = {
    runInTransaction: async <T>(work: (tx: unknown) => Promise<T>) => {
      const result = await work("tx");
      order.push("commit");
      return result;
    },
  };
  return {
    repo,
    cache,
    metricCache,
    categoryMetrics,
    transactions,
    order,
    finish: () => finish(),
  };
};
type Deps = ReturnType<typeof build>;

const WRITES: [string, (deps: Deps) => Promise<unknown>, string[]][] = [
  [
    "an update",
    ({ repo, cache, metricCache }) =>
      new UpdateCategory(repo as never, cache as never, metricCache).execute({
        userId: USER,
        organizationId: ORG,
        categoryId: ID,
        color: "#000000",
      }),
    ["write"],
  ],
  [
    "a delete",
    ({ repo, cache, metricCache, categoryMetrics, transactions }) =>
      new DeleteCategory(
        repo as never,
        cache as never,
        metricCache,
        categoryMetrics,
        transactions,
      ).execute({ userId: USER, organizationId: ORG, categoryId: ID }),
    // The category first, whose lock keeps new metrics out, and both before the clears (ADR-0158).
    ["write", "metrics left", "commit"],
  ],
];

describe.each(WRITES)("%s of a category", (_label, write, writes) => {
  it("clears its own caches and the metrics', together, after the write", async () => {
    const deps = build();

    const done = write(deps);
    // Every clear has started while none has finished, so a Redis that hangs costs
    // one deadline, not three (ADR-0123).
    await new Promise((resolve) => setImmediate(resolve));
    expect(deps.order.slice(0, writes.length)).toEqual(writes);
    expect(deps.order.slice(writes.length).sort()).toEqual([
      "entry",
      "lists",
      "metrics",
    ]);

    deps.finish();
    await done;
    expect(deps.cache.delByPattern).toHaveBeenCalledWith(
      categoryListPattern(USER, ORG),
    );
    expect(deps.cache.delete).toHaveBeenCalledWith(
      categoryEntryKey(ORG, USER, ID),
    );
    expect(deps.metricCache.invalidateAllMetrics).toHaveBeenCalledWith(
      USER,
      ORG,
    );
  });

  it("clears nothing when the write fails", async () => {
    const deps = build();
    deps.repo.update.mockRejectedValueOnce(new Error("no database"));
    deps.repo.delete.mockRejectedValueOnce(new Error("no database"));

    await expect(write(deps)).rejects.toThrow("no database");

    expect(deps.order).toEqual([]);
  });
});
