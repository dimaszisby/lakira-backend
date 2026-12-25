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
  const cache = { isEnabled: () => enabled, invalidateMetrics: clear("own") };
  const caches = new ClearMetricCaches(cache, related);
  const repo = {
    findOwnedById: jest.fn(async () => metric),
    categoryExists: jest.fn(async () => true),
    save: jest.fn(async (_org: string, saved: Metric) => {
      order.push("write");
      return saved;
    }),
    delete: jest.fn(async () => {
      order.push("write");
    }),
  };
  return { caches, related, cache, repo, order, finish: () => finish() };
};
type Deps = ReturnType<typeof build>;

const WRITES: [string, (deps: Deps) => Promise<unknown>, string[]][] = [
  [
    "an update that moves it and changes its unit",
    ({ repo, caches }) =>
      new UpdateMetric(repo as never, caches).execute({
        ...owner,
        metricId: "metric-1",
        data: { categoryId: "category-2", defaultUnit: "km" },
      }),
    ["categories", "charts", "own"],
  ],
  [
    "a delete",
    ({ repo, caches }) =>
      new DeleteMetric(repo as never, caches).execute({
        ...owner,
        metricId: "metric-1",
      }),
    ["categories", "logs", "own", "settings"],
  ],
];

describe.each(WRITES)("%s of a metric", (_label, write, expected) => {
  it("clears after the write, every cache at once", async () => {
    const deps = build();

    const done = write(deps);
    // Every clear has started while none has finished, so a Redis that hangs costs one
    // deadline and not one for each (ADR-0123).
    await new Promise((resolve) => setImmediate(resolve));
    expect(deps.order[0]).toBe("write");
    expect(deps.order.slice(1).sort()).toEqual(expected);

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

    expect(deps.order).toEqual(["write"]);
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
});
