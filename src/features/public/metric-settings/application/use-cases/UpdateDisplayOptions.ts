import {
  NotFoundError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { MetricSettingsRepository } from "../../domain/repositories/MetricSettingsRepository.js";
import { CacheInvalidationPort } from "../ports/CacheInvalidationPort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { MetricSettings } from "../../domain/entities/MetricSettings.js";

/** A patch: a missing or null field keeps the setting's current value. */
export type DisplayOptionsPatch = {
  showOnDashboard?: boolean | null;
  priority?: number | null;
  chartType?: string | null;
  color?: string | null;
};

type Input = {
  userId: string;
  organizationId: string;
  settingsId: string;
  displayOptions: DisplayOptionsPatch;
};

export class UpdateDisplayOptions {
  constructor(
    private repo: MetricSettingsRepository,
    private cache: CacheInvalidationPort,
    private transactions: TransactionPort,
  ) {}

  async execute({
    userId,
    organizationId,
    settingsId,
    displayOptions,
  }: Input): Promise<MetricSettings> {
    if (!userId) throw new UnauthorizedError("User not authenticated");
    const saved = await this.transactions.runInTransaction(async (tx) => {
      const settings = await this.repo.findByIdForUpdate(
        userId,
        organizationId,
        settingsId,
        tx,
      );
      if (!settings) throw new NotFoundError("Metric Settings not found");
      const current = settings.snapshot().displayOptions;

      settings.updateDisplayOptions({
        showOnDashboard:
          displayOptions.showOnDashboard ?? current.showOnDashboard,
        priority: displayOptions.priority ?? current.priority,
        chartType: displayOptions.chartType ?? current.chartType,
        color: displayOptions.color ?? current.color,
      });

      return this.repo.save(organizationId, settings, tx);
    });
    await this.cache.invalidate(
      userId,
      organizationId,
      saved.metricId,
      saved.id,
    );
    return saved;
  }
}
