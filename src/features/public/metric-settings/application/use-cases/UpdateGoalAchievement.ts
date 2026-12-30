import {
  NotFoundError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { MetricSettingsRepository } from "../../domain/repositories/MetricSettingsRepository.js";
import { CacheInvalidationPort } from "../ports/CacheInvalidationPort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { MetricSettings } from "../../domain/entities/MetricSettings.js";

type Input = {
  userId: string;
  organizationId: string;
  settingsId: string;
};

export class UpdateGoalAchievement {
  constructor(
    private repo: MetricSettingsRepository,
    private cache: CacheInvalidationPort,
    private transactions: TransactionPort,
  ) {}

  async execute({
    userId,
    organizationId,
    settingsId,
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

      settings.markAchieved();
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
