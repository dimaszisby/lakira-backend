import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import {
  MetricSettings,
  type UpdateMetricSettingsProps,
} from "../../domain/entities/MetricSettings.js";
import { MetricSettingsRepository } from "../../domain/repositories/MetricSettingsRepository.js";
import { CacheInvalidationPort } from "../ports/CacheInvalidationPort.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

/**
 * What a settings update may carry. The entity's own update props, except that the
 * two dates may arrive as the strings a request carries; `execute` turns them into
 * dates. `isActive` is not one: no request can send it (dto-and-display-options-polish
 * D-03). `metricId` changes nothing: it may only name the metric the settings already
 * belong to (ADR-0138).
 */
export type MetricSettingsChanges = Omit<
  UpdateMetricSettingsProps,
  "startDate" | "deadlineDate" | "isActive"
> & {
  metricId?: string;
  startDate?: Date | string | null;
  deadlineDate?: Date | string | null;
};

type Input = {
  userId: string;
  organizationId: string;
  settingsId: string;
  changes: MetricSettingsChanges;
};

export class UpdateMetricSettings {
  constructor(
    private repo: MetricSettingsRepository,
    private cache: CacheInvalidationPort,
    private transactions: TransactionPort,
  ) {}

  async execute({
    userId,
    organizationId,
    settingsId,
    changes,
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
      // A UUID means the same in either case, and the stored one is lower case.
      if (
        changes.metricId !== undefined &&
        changes.metricId.toLowerCase() !== settings.metricId.toLowerCase()
      ) {
        throw new ValidationError(
          "metricId must be the metric these settings belong to.",
        );
      }

      const update: UpdateMetricSettingsProps = {};
      if (changes.goalEnabled !== undefined)
        update.goalEnabled = changes.goalEnabled;
      if (changes.goalType !== undefined) update.goalType = changes.goalType;
      if (changes.goalValue !== undefined) update.goalValue = changes.goalValue;
      if (changes.timeFrameEnabled !== undefined) {
        update.timeFrameEnabled = changes.timeFrameEnabled;
      }
      if (changes.startDate !== undefined) {
        update.startDate = changes.startDate
          ? new Date(changes.startDate)
          : null;
      }
      if (changes.deadlineDate !== undefined) {
        update.deadlineDate = changes.deadlineDate
          ? new Date(changes.deadlineDate)
          : null;
      }
      if (changes.alertEnabled !== undefined)
        update.alertEnabled = changes.alertEnabled;
      if (changes.alertThresholds !== undefined) {
        update.alertThresholds = changes.alertThresholds;
      }
      if (changes.displayOptions !== undefined) {
        update.displayOptions = changes.displayOptions;
      }

      settings.updateDetails(update);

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
