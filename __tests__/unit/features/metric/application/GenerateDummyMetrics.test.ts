import { describe, it, expect, jest } from "@jest/globals";
import { GenerateDummyMetrics } from "@/features/metric/application/use-cases/GenerateDummyMetrics.js";

const build = () => {
  const order: string[] = [];
  const TX = { id: "tx-1" };
  let next = 0;
  const repo = {
    create: jest.fn(async (..._args: unknown[]) => ({
      id: `metric-${++next}`,
    })),
  };
  const settings = {
    createDefault: jest.fn(async () => undefined),
    createDefaults: jest.fn(async (..._args: unknown[]) => {
      order.push("settings");
    }),
  };
  const caches = {
    created: jest.fn(async (..._args: unknown[]) => {
      order.push("cache");
    }),
  };
  const tx = {
    runInTransaction: jest.fn(
      async (work: (t: unknown) => Promise<unknown>) => {
        const result = await work(TX);
        order.push("commit");
        return result;
      },
    ),
  };
  const sut = new GenerateDummyMetrics(
    repo as never,
    settings,
    caches as never,
    tx as never,
  );
  return { sut, repo, settings, caches, order, TX };
};
const input = { userId: "user-1", organizationId: "org-1", count: 3 };

// #424 K42: a dummy metric had no settings row, unlike one that CreateMetric makes.
describe("GenerateDummyMetrics", () => {
  it("writes the batch's settings once, in the metrics' transaction, then clears the cache", async () => {
    const { sut, repo, settings, caches, order, TX } = build();

    const metrics = await sut.execute(input);

    expect(metrics.map(({ id }) => id)).toEqual([
      "metric-1",
      "metric-2",
      "metric-3",
    ]);
    expect(repo.create.mock.calls.every(([, t]) => t === TX)).toBe(true);
    expect(settings.createDefaults.mock.calls).toEqual([
      [["metric-1", "metric-2", "metric-3"], "org-1", TX],
    ]);
    expect(order).toEqual(["settings", "commit", "cache"]);
    expect(caches.created).toHaveBeenCalledWith(
      { userId: "user-1", organizationId: "org-1" },
      metrics,
    );
  });

  it("clears nothing when the settings fail", async () => {
    const { sut, settings, order } = build();
    settings.createDefaults.mockRejectedValueOnce(new Error("no room"));

    await expect(sut.execute(input)).rejects.toThrow("no room");

    expect(order).toEqual([]);
  });
});
