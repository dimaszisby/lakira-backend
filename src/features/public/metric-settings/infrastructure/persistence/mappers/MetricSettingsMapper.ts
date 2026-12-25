import { MetricSettings } from "../../../domain/entities/MetricSettings.js";
import type { MetricSettingsAttributes } from "../models/metric-settings.sequelize.js";
import type { MetricSettingsDomain } from "@/types/domain/metric-settings.domain.js";

type DisplayOptions = MetricSettingsDomain["displayOptions"];

type MetricSettingsRow = Omit<MetricSettingsAttributes, "displayOptions"> & {
  displayOptions?: Partial<DisplayOptions> | null;
};

/** The settings as plain data, which a metric's detail carries. */
export const toDomainMetricSettings = (
  row: MetricSettingsRow,
): MetricSettingsDomain => ({
  id: row.id,
  metricId: row.metricId,
  isActive: row.isActive,
  goalEnabled: row.goalEnabled,
  goalType: row.goalType,
  goalValue: row.goalValue,
  timeFrameEnabled: row.timeFrameEnabled,
  startDate: row.startDate ? new Date(row.startDate) : null,
  deadlineDate: row.deadlineDate ? new Date(row.deadlineDate) : null,
  alertEnabled: row.alertEnabled,
  alertThresholds: row.alertThresholds,
  isAchieved: row.isAchieved,
  displayOptions: {
    showOnDashboard: row.displayOptions?.showOnDashboard ?? false,
    priority: row.displayOptions?.priority ?? 1,
    chartType: row.displayOptions?.chartType ?? "line",
    color: row.displayOptions?.color ?? "#E897A3",
  },
  createdAt: row.createdAt ?? new Date(0),
  updatedAt: row.updatedAt ?? new Date(0),
});

/** The entity, which the repository returns. */
export const toMetricSettingsEntity = (
  row: MetricSettingsRow,
): MetricSettings =>
  MetricSettings.fromPersistence(toDomainMetricSettings(row));
