import {
  toDomainMetricSettings,
  toMetricSettingsEntity,
} from "@/features/metric-settings/infrastructure/persistence/mappers/MetricSettingsMapper.js";

type Row = Parameters<typeof toDomainMetricSettings>[0];

const makeRow = (overrides: Partial<Row> = {}): Row => ({
  id: "settings-1",
  metricId: "metric-1",
  organizationId: "org-1",
  isActive: true,
  goalEnabled: false,
  goalType: null,
  goalValue: null,
  timeFrameEnabled: true,
  startDate: new Date("2026-01-01T00:00:00Z"),
  deadlineDate: new Date("2026-02-01T00:00:00Z"),
  alertEnabled: false,
  alertThresholds: null,
  isAchieved: false,
  displayOptions: {
    showOnDashboard: true,
    priority: 3,
    chartType: "bar",
    color: "#000000",
  },
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-02T00:00:00Z"),
  ...overrides,
});

// #446 H42: the repository and a metric's detail each had a conversion of their own, and the two
// read a stored null priority differently.
describe("MetricSettingsMapper", () => {
  it.each([
    ["none", null],
    ["empty ones", {}],
    // No request can store it; an old row could hold it.
    ["a null priority", { priority: null } as unknown as Row["displayOptions"]],
  ])("fills in the defaults for display options that are %s", (_, stored) => {
    const defaults = {
      showOnDashboard: false,
      priority: 1,
      chartType: "line",
      color: "#E897A3",
    };
    const row = makeRow({ displayOptions: stored });

    expect(toDomainMetricSettings(row).displayOptions).toEqual(defaults);
    expect(toMetricSettingsEntity(row).snapshot().displayOptions).toEqual(
      defaults,
    );
  });

  it("gives the entity and the plain data the same values", () => {
    const row = makeRow();

    expect(toDomainMetricSettings(row)).toMatchObject({
      displayOptions: row.displayOptions,
      startDate: row.startDate,
      deadlineDate: row.deadlineDate,
    });
    expect(toMetricSettingsEntity(row).snapshot()).toMatchObject(
      toDomainMetricSettings(row),
    );
  });
});
