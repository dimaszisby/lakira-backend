import { MetricSettingsDomain } from "@/types/domain/metric-settings.domain.js";
import { DisplayOptionsDTO, MetricSettingsResponseDTO } from "./dto.js";

// The response bodies of the metric-settings routes. They lived in the persistence
// mapper, which then exported HTTP's shapes from the database side (#320 Y49).

export const toMetricSettingsResponseDTO = (
  domain: MetricSettingsDomain,
): MetricSettingsResponseDTO => {
  const startDateString = domain.startDate?.toISOString() ?? null;
  const deadlineDateString = domain.deadlineDate?.toISOString() ?? null;

  return {
    id: domain.id,
    metricId: domain.metricId,
    isActive: domain.isActive,
    goalEnabled: domain.goalEnabled,
    goalType: domain.goalType,
    goalValue: domain.goalValue,
    timeFrameEnabled: domain.timeFrameEnabled,
    startDate: startDateString,
    deadlineDate: deadlineDateString,
    alertEnabled: domain.alertEnabled,
    alertThresholds: domain.alertThresholds,
    isAchieved: domain.isAchieved,
    displayOptions: domain.displayOptions,
    createdAt: domain.createdAt.toISOString(),
    updatedAt: domain.updatedAt.toISOString(),
  };
};

export const toDisplayOptionsResponseDTO = (
  displayOptions: MetricSettingsDomain["displayOptions"],
): DisplayOptionsDTO => ({
  showOnDashboard: displayOptions?.showOnDashboard ?? false,
  priority: displayOptions?.priority ?? 1,
  chartType: displayOptions?.chartType ?? "line",
  color: displayOptions?.color ?? "#E897A3",
});
