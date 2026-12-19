import { MetricSettings } from "../models/metric-settings.sequelize.js";
import { MetricSettingsDomain } from "@/types/domain/metric-settings.domain.js";

export const toDomainMetricSettings = (
  settings: MetricSettings,
): MetricSettingsDomain => ({
  id: settings.id,
  metricId: settings.metricId,
  isActive: settings.isActive,
  goalEnabled: settings.goalEnabled,
  goalType: settings.goalType,
  goalValue: settings.goalValue,
  timeFrameEnabled: settings.timeFrameEnabled,
  startDate: settings.startDate ? new Date(settings.startDate) : null,
  deadlineDate: settings.deadlineDate ? new Date(settings.deadlineDate) : null,
  alertEnabled: settings.alertEnabled,
  alertThresholds: settings.alertThresholds,
  isAchieved: settings.isAchieved,
  displayOptions: normalizeDisplayOptions(settings.displayOptions),
  createdAt: settings.createdAt!,
  updatedAt: settings.updatedAt!,
});

export const toDomainDisplayOptions = (
  settings: MetricSettings,
): MetricSettingsDomain["displayOptions"] =>
  normalizeDisplayOptions(settings.displayOptions);

type DisplayOptionsRow =
  | Partial<MetricSettingsDomain["displayOptions"]>
  | null
  | undefined;

const normalizeDisplayOptions = (
  opts: DisplayOptionsRow = {},
): MetricSettingsDomain["displayOptions"] => ({
  showOnDashboard: opts?.showOnDashboard ?? false,
  priority: opts?.priority ?? 1,
  chartType: opts?.chartType ?? "line",
  color: opts?.color ?? "#E897A3",
});
