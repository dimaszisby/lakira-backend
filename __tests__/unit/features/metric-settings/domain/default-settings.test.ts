import { describe, it, expect } from "@jest/globals";
import { MetricSettings } from "@/features/metric-settings/domain/entities/MetricSettings.js";
import { defaultMetricSettings } from "@/features/metric-settings/domain/default-settings.js";

// #320 Y44: the row a new metric got held alertThresholds 80 with alerts off. The
// entity clears a threshold when alerts go off, so it never holds that state itself.
describe("defaultMetricSettings", () => {
  const defaults = defaultMetricSettings("metric-1", "org-1");

  it("names the metric and organization it is for", () => {
    expect(defaults).toMatchObject({
      metricId: "metric-1",
      organizationId: "org-1",
    });
  });

  it("holds no threshold while alerts are off", () => {
    expect(defaults.alertEnabled).toBe(false);
    expect(defaults.alertThresholds).toBeNull();
  });

  it("passes the entity's rules unchanged", () => {
    // The entity holds no organization; the repository scopes the row by it.
    const { organizationId, ...props } = defaults;
    const settings = MetricSettings.fromPersistence({
      ...props,
      id: "settings-1",
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });

    // The rules run when the toggles are written; the default survives them as it is.
    settings.updateDetails({
      goalEnabled: defaults.goalEnabled,
      timeFrameEnabled: defaults.timeFrameEnabled,
      alertEnabled: defaults.alertEnabled,
      alertThresholds: defaults.alertThresholds,
    });

    const { id, createdAt, updatedAt, ...rest } = settings.snapshot();
    expect(organizationId).toBe("org-1");
    expect(rest).toEqual(props);
  });

  it("is a new object each time", () => {
    const other = defaultMetricSettings("metric-1", "org-1");
    expect(other).toEqual(defaults);
    expect(other).not.toBe(defaults);
    expect(other.displayOptions).not.toBe(defaults.displayOptions);
  });
});
