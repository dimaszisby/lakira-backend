import { describe, it, expect, jest } from "@jest/globals";

jest.mock(
  "@/features/metric-settings/infrastructure/persistence/MetricSettingsRepositorySequelize.js",
  () => ({
    MetricSettingsRepositorySequelize: jest.fn(),
  }),
);

import { DefaultMetricSettingsSequelize } from "@/features/metric-settings/infrastructure/providers/DefaultMetricSettingsSequelize.js";
import { defaultMetricSettings } from "@/features/metric-settings/domain/default-settings.js";
import type { MetricSettingsRepository } from "@/features/metric-settings/domain/repositories/MetricSettingsRepository.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

// #320 Y44: the settings row a new metric gets is written by metric-settings, through
// its own repository, in the metric's transaction.
describe("DefaultMetricSettingsSequelize", () => {
  it("creates the default settings in the transaction it is handed", async () => {
    const create = jest.fn<MetricSettingsRepository["create"]>();
    const repo = { create } as unknown as MetricSettingsRepository;
    const tx = { id: "tx-1" } as unknown as PersistenceTransaction;

    await new DefaultMetricSettingsSequelize(repo).createDefault(
      "metric-1",
      "org-1",
      tx,
    );

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      defaultMetricSettings("metric-1", "org-1"),
      tx,
    );
  });

  // #424 K42: a dummy batch, in one statement.
  it("creates a batch's default settings in one call", async () => {
    const createMany = jest.fn<MetricSettingsRepository["createMany"]>();
    const repo = { createMany } as unknown as MetricSettingsRepository;
    const tx = { id: "tx-1" } as unknown as PersistenceTransaction;

    await new DefaultMetricSettingsSequelize(repo).createDefaults(
      ["metric-1", "metric-2"],
      "org-1",
      tx,
    );

    expect(createMany.mock.calls).toEqual([
      [
        [
          defaultMetricSettings("metric-1", "org-1"),
          defaultMetricSettings("metric-2", "org-1"),
        ],
        tx,
      ],
    ]);
  });
});
