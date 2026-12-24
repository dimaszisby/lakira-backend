import {
  ConflictError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { MetricSettings } from "../../domain/entities/MetricSettings.js";
import {
  DEFAULT_ALERT_THRESHOLD,
  defaultMetricSettings,
} from "../../domain/default-settings.js";
import {
  CreateMetricSettingsDTO,
  MetricSettingsRepository,
} from "../../domain/repositories/MetricSettingsRepository.js";
import { CacheInvalidationPort } from "../ports/CacheInvalidationPort.js";
import type { MetricAccessPort } from "../ports/MetricAccessPort.js";

export type CreateMetricSettingsInput = Partial<CreateMetricSettingsDTO> & {
  userId: string;
  organizationId: string;
  metricId: string;
};

export class CreateMetricSettings {
  constructor(
    private repo: MetricSettingsRepository,
    private cache: CacheInvalidationPort,
    private metricAccess: MetricAccessPort,
  ) {}

  async execute(input: CreateMetricSettingsInput): Promise<MetricSettings> {
    const { userId, organizationId, metricId } = input;
    if (!userId) throw new UnauthorizedError("User not authenticated");

    await this.metricAccess.ensureMetricOwnership(
      userId,
      organizationId,
      metricId,
    );

    const existing = await this.repo.findByMetricId(organizationId, metricId);
    if (existing) {
      throw new ConflictError("Metric settings already exist for this metric");
    }

    const defaults = defaultMetricSettings(metricId, organizationId);
    const row = MetricSettings.forCreate({
      metricId,
      organizationId,
      isActive: input.isActive ?? defaults.isActive,
      goalEnabled: input.goalEnabled ?? defaults.goalEnabled,
      goalType: input.goalType ?? defaults.goalType,
      goalValue: input.goalValue ?? defaults.goalValue,
      timeFrameEnabled: input.timeFrameEnabled ?? defaults.timeFrameEnabled,
      startDate: input.startDate ?? defaults.startDate,
      deadlineDate: input.deadlineDate ?? defaults.deadlineDate,
      alertEnabled: input.alertEnabled ?? defaults.alertEnabled,
      alertThresholds: input.alertThresholds ?? DEFAULT_ALERT_THRESHOLD,
      isAchieved: false,
      displayOptions: {
        showOnDashboard:
          input.displayOptions?.showOnDashboard ??
          defaults.displayOptions.showOnDashboard,
        priority:
          input.displayOptions?.priority ?? defaults.displayOptions.priority,
        chartType:
          input.displayOptions?.chartType ?? defaults.displayOptions.chartType,
        color: input.displayOptions?.color ?? defaults.displayOptions.color,
      },
    });
    const created = await this.repo.create(row);

    await this.cache.invalidate(userId, organizationId, metricId, created.id);
    return created;
  }
}
