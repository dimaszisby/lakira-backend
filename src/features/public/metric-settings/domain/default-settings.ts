import type { CreateMetricSettingsDTO } from "./repositories/MetricSettingsRepository.js";

/** The threshold `POST /metric-settings` gives alerts it turns on without one. */
export const DEFAULT_ALERT_THRESHOLD = 80;

/**
 * The settings a metric starts with: no goal, no time frame, alerts off, shown on
 * the dashboard. Both the row a new metric gets and `CreateMetricSettings` start
 * from it, so the defaults are written once (#320 Y44).
 *
 * Alerts off means no threshold, as `MetricSettings.updateDetails` keeps it. The
 * metric feature wrote its own row with `alertThresholds: 80` and alerts off, a
 * state the entity never produces.
 */
export const defaultMetricSettings = (
  metricId: string,
  organizationId: string,
): CreateMetricSettingsDTO => ({
  metricId,
  organizationId,
  isActive: true,
  goalEnabled: false,
  goalType: null,
  goalValue: null,
  timeFrameEnabled: false,
  startDate: null,
  deadlineDate: null,
  alertEnabled: false,
  alertThresholds: null,
  isAchieved: false,
  displayOptions: {
    showOnDashboard: true,
    priority: 1,
    chartType: "line",
    color: "#E897A3",
  },
});
