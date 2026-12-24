import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { defaultMetricSettings } from "../../domain/default-settings.js";
import type { MetricSettingsRepository } from "../../domain/repositories/MetricSettingsRepository.js";
import { MetricSettingsRepositorySequelize } from "../persistence/MetricSettingsRepositorySequelize.js";

/**
 * The settings row a new metric gets, written by this feature, which owns the table
 * (#320 Y44, ADR-0115). The metric feature declares the port this satisfies and
 * `src/composition/` hands it this adapter; metric wrote the row through the model
 * registry until then, with defaults of its own the settings entity refuses.
 *
 * `tx` is the metric's: the row is created in the transaction that creates it.
 */
export class DefaultMetricSettingsSequelize {
  constructor(
    private repo: MetricSettingsRepository = new MetricSettingsRepositorySequelize(),
  ) {}

  async createDefault(
    metricId: string,
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<void> {
    await this.repo.create(defaultMetricSettings(metricId, organizationId), tx);
  }

  async createDefaults(
    metricIds: string[],
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<void> {
    await this.repo.createMany(
      metricIds.map((id) => defaultMetricSettings(id, organizationId)),
      tx,
    );
  }
}
