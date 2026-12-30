import { describe, it, expect, jest } from "@jest/globals";
import { ClearMetricCaches } from "@/features/metric/application/clear-metric-caches.js";
import { DeleteMetric } from "@/features/metric/application/use-cases/DeleteMetric.js";
import { UpdateMetric } from "@/features/metric/application/use-cases/UpdateMetric.js";
import { Metric } from "@/features/metric/domain/entities/Metric.js";

// #437 J42, J43. What each write clears is proved on a live Redis in
// `MetricWriteClearsCaches.integration.test.ts`; this holds the order and the timing.
const USER = "user-1";
const ORG = "org-1";
const owner = { userId: USER, organizationId: ORG };

const build = ({ enabled = true } = {}) => {
  const metric = Metric.fromPersistence({
    id: "metric-1",
    userId: USER,
    name: "Steps",
    defaultUnit: "steps",
    isPublic: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    categoryId: "category-1",
    originalMetricId: null,
    description: null,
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
  const related = {
    categories: { invalidateCategories: clear("categories") },
    settings: {
      invalidateSettingsLists: clear("settings lists"),
      invalidateAllSettings: clear("settings"),
    },
    logs: { invalidateLogsOfMetric: clear("logs") },
    charts: { invalidateByMetric: clear("charts") },
  };
  const cache = {
    isEnabled: () => enabled,
    invalidateMetrics: clear("own"),
    invalidateAllMetrics: clear("every metric"),
  };
  const caches = new ClearMetricCaches(cache, related);
  const repo = {
    findOwnedById: jest.fn(async () => metric),
    findOwnedByIdForUpdate: jest.fn(async () => metric),
    lockCategory: jest.fn(async () => true),
    save: jest.fn(async (_org: string, saved: Metric) => {
      order.push("write");
      return saved;
    }),
    delete: jest.fn(async () => {
      order.push("write");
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
    caches,
    related,
    cache,
    repo,
    transactions,
    order,
    finish: () => finish(),
  };
};
type Deps = ReturnType<typeof build>;

const WRITES: [string, (deps: Deps) => Promise<unknown>, string[], string[]][] =
  [
    [
      "an update that moves it and changes its unit",
      ({ repo, caches, transactions }) =>
        new UpdateMetric(repo as never, caches, transactions).execute({
          ...owner,
          metricId: "metric-1",
          data: { categoryId: "category-2", defaultUnit: "km" },
        }),
      ["write", "commit"],
      ["categories", "charts", "every metric"],
    ],
    [
      "a delete",
      ({ repo, caches }) =>
        new DeleteMetric(repo as never, caches).execute({
          ...owner,
          metricId: "metric-1",
        }),
      ["write"],
      ["categories", "every metric", "logs", "settings"],
    ],
  ];

describe.each(WRITES)("%s of a metric", (_label, write, writes, expected) => {
  it("clears after the write, every cache at once", async () => {
    const deps = build();

    const done = write(deps);
    // Every clear has started while none has finished, so a Redis that hangs costs one
    // deadline and not one for each (ADR-0123).
    await new Promise((resolve) => setImmediate(resolve));
    expect(deps.order.slice(0, writes.length)).toEqual(writes);
    expect(deps.order.slice(writes.length).sort()).toEqual(expected);

    deps.finish();
    await done;
  });

  it("clears nothing when the write fails", async () => {
    const deps = build();
    deps.repo.save.mockRejectedValueOnce(new Error("no database"));
    deps.repo.delete.mockRejectedValueOnce(new Error("no database"));

    await expect(write(deps)).rejects.toThrow("no database");

    expect(deps.order).toEqual([]);
  });

  it("calls no cache while Redis is not ready", async () => {
    const deps = build({ enabled: false });

    await write(deps);

    expect(deps.order).toEqual(writes);
  });
});

describe("ClearMetricCaches", () => {
  it("names both categories of a move, the one left first", async () => {
    const deps = build();
    deps.finish();

    await WRITES[0]![1](deps);

    expect(deps.related.categories.invalidateCategories.mock.calls).toEqual([
      [USER, ORG, ["category-1", "category-2"]],
    ]);
  });

  it("names a category once for a batch, and none for a metric without one", async () => {
    const { caches, related, order, finish } = build();
    finish();

    await caches.created(owner, [
      { categoryId: "category-1" },
      { categoryId: null },
      { categoryId: "category-1" },
    ]);
    expect(related.categories.invalidateCategories.mock.calls).toEqual([
      [USER, ORG, ["category-1"]],
    ]);

    order.length = 0;
    await caches.created(owner, [{ categoryId: null }]);
    expect(order.sort()).toEqual(["own", "settings lists"]);
  });

  // #491: a metric's detail carries its category, count included, so a write that changes a
  // count shows in the detail of every other metric of that category.
  describe("clears every metric's detail when a category's count changed", () => {
    const at = (categoryId: string | null) => ({
      id: "metric-1",
      categoryId,
      defaultUnit: "steps",
    });
    type Case = [string, (caches: ClearMetricCaches) => Promise<void>];
    const run = async (write: Case[1]) => {
      const { caches, cache, finish } = build();
      finish();
      await write(caches);
      return {
        every: cache.invalidateAllMetrics.mock.calls,
        own: cache.invalidateMetrics.mock.calls,
      };
    };

    it.each<Case>([
      ["a create", (c) => c.created(owner, [at("category-1")])],
      ["a move in", (c) => c.updated(owner, at(null), at("category-1"))],
      ["a move out", (c) => c.updated(owner, at("category-1"), at(null))],
      ["a delete", (c) => c.deleted(owner, at("category-1"))],
    ])("%s", async (_label, write) => {
      expect(await run(write)).toEqual({ every: [[USER, ORG]], own: [] });
    });

    it.each<Case>([
      [
        "an update that moves nothing",
        (c) => c.updated(owner, at("category-1"), at("category-1")),
      ],
      ["a delete without a category", (c) => c.deleted(owner, at(null))],
    ])("and only its own after %s", async (_label, write) => {
      expect(await run(write)).toEqual({
        every: [],
        own: [[USER, ORG, "metric-1"]],
      });
    });
  });
});
