import {
  MetricSettings,
  type MetricSettingsProps,
  type UpdateMetricSettingsProps,
} from "@/features/metric-settings/domain/entities/MetricSettings.js";
import { defaultMetricSettings } from "@/features/metric-settings/domain/default-settings.js";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";

const makeSettings = (overrides: Partial<MetricSettingsProps> = {}) =>
  MetricSettings.fromPersistence({
    id: "settings-1",
    metricId: "metric-1",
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
      color: "#fff",
    },
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
    ...overrides,
  });

const START = new Date("2024-05-01T00:00:00Z");
const DEADLINE = new Date("2024-06-01T00:00:00Z");
const LATER = new Date("2024-07-01T00:00:00Z");
const MID_MAY = new Date("2024-05-15T00:00:00Z");

const ALL_ON = {
  goalEnabled: true,
  goalType: "cumulative",
  goalValue: 100,
  timeFrameEnabled: true,
  startDate: START,
  deadlineDate: DEADLINE,
  alertEnabled: true,
  alertThresholds: 80,
} as const;
const ALL_OFF = {
  goalEnabled: false,
  goalType: null,
  goalValue: null,
  timeFrameEnabled: false,
  startDate: null,
  deadlineDate: null,
  alertEnabled: false,
  alertThresholds: null,
} as const;

/** The fields the three flags govern. */
const groupsOf = (props: object) =>
  Object.fromEntries(
    Object.keys(ALL_ON).map((key) => [
      key,
      (props as Record<string, unknown>)[key],
    ]),
  );

const refusalOf = (run: () => unknown): ValidationError => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error("expected a refusal");
};

describe("MetricSettings entity", () => {
  it("updates details when invariants satisfied", () => {
    const settings = makeSettings();
    settings.updateDetails({
      goalEnabled: true,
      goalType: "cumulative",
      goalValue: 100,
      timeFrameEnabled: true,
      startDate: new Date("2024-05-01T00:00:00Z"),
      deadlineDate: new Date("2024-06-01T00:00:00Z"),
      alertEnabled: true,
      alertThresholds: 80,
    });

    const snapshot = settings.snapshot();
    expect(snapshot.goalEnabled).toBe(true);
    expect(snapshot.goalType).toBe("cumulative");
    expect(snapshot.goalValue).toBe(100);
    expect(snapshot.timeFrameEnabled).toBe(true);
    expect(snapshot.startDate?.toISOString()).toBe("2024-05-01T00:00:00.000Z");
    expect(snapshot.deadlineDate?.toISOString()).toBe(
      "2024-06-01T00:00:00.000Z",
    );
    expect(snapshot.alertEnabled).toBe(true);
    expect(snapshot.alertThresholds).toBe(80);
  });

  it("throws when goal enabled without type/value", () => {
    const settings = makeSettings();
    expect(() =>
      settings.updateDetails({
        goalEnabled: true,
        goalType: null,
        goalValue: null,
      }),
    ).toThrow(ValidationError);
  });

  it("throws when timeframe invalid", () => {
    const settings = makeSettings();
    expect(() =>
      settings.updateDetails({
        timeFrameEnabled: true,
        startDate: new Date("2024-07-01T00:00:00Z"),
        deadlineDate: new Date("2024-06-01T00:00:00Z"),
      }),
    ).toThrow(ValidationError);
  });

  it("throws when alert enabled without thresholds", () => {
    const settings = makeSettings();
    expect(() =>
      settings.updateDetails({ alertEnabled: true, alertThresholds: null }),
    ).toThrow(ValidationError);
  });

  it("resets goal/timeframe/alerts when toggled off", () => {
    const settings = makeSettings();
    settings.updateDetails({
      goalEnabled: false,
      timeFrameEnabled: false,
      alertEnabled: false,
    });
    const snapshot = settings.snapshot();
    expect(snapshot.goalType).toBeNull();
    expect(snapshot.goalValue).toBeNull();
    expect(snapshot.startDate).toBeNull();
    expect(snapshot.deadlineDate).toBeNull();
    expect(snapshot.alertThresholds).toBeNull();
  });

  // #390 Q24 (ADR-0132)
  it.each([
    [{ showOnDashboard: false }],
    [{ priority: 5 }],
    [{ chartType: "bar" }],
    [{ color: "#000" }],
    [{}],
    [{ priority: 5, showOnDashboard: undefined, color: undefined }],
  ])("keeps the display options an update does not send: %j", (sent) => {
    const settings = makeSettings();
    // Read before the call, which used to write showOnDashboard into what it was given.
    const asSent = JSON.parse(JSON.stringify(sent));
    const expected = { ...settings.snapshot().displayOptions, ...asSent };

    settings.updateDetails({ displayOptions: sent });

    expect(settings.snapshot().displayOptions).toStrictEqual(expected);
    expect(JSON.parse(JSON.stringify(sent))).toEqual(asSent);
  });

  // #391 Q42 (ADR-0133): each rule judged the fields sent, so a value could be stored
  // under a flag that was off, and a flag that was on could lose its value.
  describe("judges an update as the row it leaves", () => {
    it.each<[string, UpdateMetricSettingsProps, object]>([
      ["a goal value", { goalValue: 5 }, { goalValue: 5 }],
      ["a goal type", { goalType: "incremental" }, { goalType: "incremental" }],
      ["a threshold", { alertThresholds: 50 }, { alertThresholds: 50 }],
      ["a threshold of 0", { alertThresholds: 0 }, { alertThresholds: 0 }],
      [
        "both dates",
        { startDate: DEADLINE, deadlineDate: LATER },
        { startDate: DEADLINE, deadlineDate: LATER },
      ],
    ])("stores %s sent without the flag that is on", (_what, sent, changed) => {
      const settings = makeSettings(ALL_ON);

      settings.updateDetails(sent);

      expect(groupsOf(settings.snapshot())).toEqual({ ...ALL_ON, ...changed });
    });

    it.each<[string, string, UpdateMetricSettingsProps]>([
      ["goalValue", "goalEnabled", { goalValue: 5 }],
      ["goalType", "goalEnabled", { goalType: "cumulative" }],
      ["goalType", "goalEnabled", { goalType: "cumulative", goalValue: 5 }],
      ["goalValue", "goalEnabled", { goalType: null, goalValue: 5 }],
      ["alertThresholds", "alertEnabled", { alertThresholds: 50 }],
      ["alertThresholds", "alertEnabled", { alertThresholds: 0 }],
    ])("refuses %s while %s is off and not sent: %j", (field, flag, sent) => {
      const settings = makeSettings();

      const refusal = refusalOf(() => settings.updateDetails(sent));

      expect(refusal.field).toBe(field);
      expect(refusal.message).toContain(`${flag}: true`);
      expect(settings.snapshot()).toEqual(makeSettings().snapshot());
    });

    it.each<[string, string, UpdateMetricSettingsProps]>([
      ["goalValue", "goalEnabled", { goalValue: null }],
      ["goalType", "goalEnabled", { goalType: null }],
      ["goalType", "goalEnabled", { goalType: null, goalValue: 5 }],
      ["alertThresholds", "alertEnabled", { alertThresholds: null }],
    ])("refuses an empty %s while %s is on: %j", (field, flag, sent) => {
      const settings = makeSettings(ALL_ON);

      const refusal = refusalOf(() => settings.updateDetails(sent));

      expect(refusal.field).toBe(field);
      expect(refusal.message).toContain(`${flag}: false`);
      expect(settings.snapshot()).toEqual(makeSettings(ALL_ON).snapshot());
    });

    it.each<[UpdateMetricSettingsProps]>([
      [{ goalValue: null }],
      [{ goalType: null, goalValue: null }],
      [{ alertThresholds: null }],
      [{ goalValue: undefined, alertThresholds: undefined }],
    ])("lets a null through for what is off: %j", (sent) => {
      const settings = makeSettings();

      settings.updateDetails(sent);

      expect(groupsOf(settings.snapshot())).toEqual(ALL_OFF);
    });

    it.each<[UpdateMetricSettingsProps, object]>([
      [
        { goalEnabled: false, goalType: "cumulative", goalValue: 5 },
        { goalEnabled: false, goalType: null, goalValue: null },
      ],
      [
        { alertEnabled: false, alertThresholds: 50 },
        { alertEnabled: false, alertThresholds: null },
      ],
      [
        { timeFrameEnabled: false, startDate: START, deadlineDate: DEADLINE },
        { timeFrameEnabled: false, startDate: null, deadlineDate: null },
      ],
    ])("clears what a flag sent as false governs: %j", (sent, changed) => {
      const settings = makeSettings(ALL_ON);

      settings.updateDetails(sent);

      expect(groupsOf(settings.snapshot())).toEqual({ ...ALL_ON, ...changed });
    });

    it.each<[string, UpdateMetricSettingsProps]>([
      ["goalType", { goalEnabled: true, goalValue: 5 }],
      ["goalValue", { goalEnabled: true, goalType: "cumulative" }],
      ["alertThresholds", { alertEnabled: true }],
      ["startDate", { timeFrameEnabled: true, deadlineDate: LATER }],
      ["deadlineDate", { timeFrameEnabled: true, startDate: START }],
      ["deadlineDate", { startDate: START }],
    ])(
      "takes the values of a flag sent as true from the request: no %s",
      (_missing, sent) => {
        // Stored ones do not stand in, as the spec says.
        const settings = makeSettings(ALL_ON);

        refusalOf(() => settings.updateDetails(sent));

        expect(settings.snapshot()).toEqual(makeSettings(ALL_ON).snapshot());
      },
    );

    it("turns the time frame on for dates sent without the flag", () => {
      const settings = makeSettings();

      settings.updateDetails({ startDate: START, deadlineDate: DEADLINE });

      expect(groupsOf(settings.snapshot())).toEqual({
        ...ALL_OFF,
        timeFrameEnabled: true,
        startDate: START,
        deadlineDate: DEADLINE,
      });
    });

    // Rows written before the rule: the metric feature once stored a threshold with
    // alerts off (#320 Y44), and an update could empty a goal that was on.
    const CONTRADICTORY = {
      ...ALL_OFF,
      goalEnabled: true,
      goalType: "cumulative",
      alertThresholds: 80,
    } as const;

    it("leaves a contradiction the update does not touch", () => {
      const settings = makeSettings(CONTRADICTORY);

      settings.updateDetails({ displayOptions: { priority: 5 } });

      expect(groupsOf(settings.snapshot())).toEqual(CONTRADICTORY);
      expect(settings.snapshot().displayOptions.priority).toBe(5);
    });

    it("corrects a contradiction the update touches, or refuses to keep it", () => {
      const settings = makeSettings(CONTRADICTORY);

      const refusal = refusalOf(() =>
        settings.updateDetails({ goalType: "incremental" }),
      );
      expect(refusal.field).toBe("goalValue");

      settings.updateDetails({ goalValue: 5, alertThresholds: null });
      expect(groupsOf(settings.snapshot())).toEqual({
        ...CONTRADICTORY,
        goalValue: 5,
        alertThresholds: null,
      });
    });

    it("writes nothing into the update it is given", () => {
      const sent: UpdateMetricSettingsProps = {
        goalEnabled: false,
        goalValue: 5,
        alertEnabled: false,
        alertThresholds: 50,
        timeFrameEnabled: false,
        startDate: START,
      };
      const copy = { ...sent };

      makeSettings(ALL_ON).updateDetails(sent);

      expect(sent).toStrictEqual(copy);
    });
  });

  // #391 Q42: a create skipped the entity, and stored whatever came with a flag off.
  describe("forCreate", () => {
    const values = (overrides: object) => ({
      ...defaultMetricSettings("metric-1", "org-1"),
      ...overrides,
    });

    it("stores what is off as empty", () => {
      expect(
        MetricSettings.forCreate(
          values({
            goalType: "cumulative",
            goalValue: 5,
            startDate: START,
            deadlineDate: DEADLINE,
            alertThresholds: 80,
          }),
        ),
      ).toEqual(values({}));
    });

    it("keeps what is on, and everything outside the three groups", () => {
      const sent = values({ ...ALL_ON, isActive: false });

      expect(MetricSettings.forCreate(sent)).toEqual(sent);
    });

    it.each([
      [{ goalEnabled: true, goalType: "cumulative" }],
      [{ timeFrameEnabled: true, startDate: START }],
      [{ timeFrameEnabled: true, startDate: LATER, deadlineDate: START }],
      [{ alertEnabled: true }],
    ])("refuses a flag without its values: %j", (sent) => {
      refusalOf(() => MetricSettings.forCreate(values(sent)));
    });
  });

  // ADR-0143: the request schemas refuse it first; code that skips them meets it here.
  describe.each(["chartType", "color"] as const)(
    "the length of %s",
    (field) => {
      const options = (length: number) => ({
        showOnDashboard: true,
        priority: 1,
        chartType: "line",
        color: "#fff",
        [field]: "\u{1F3A8}".repeat(length),
      });
      const writes: [string, (length: number) => unknown][] = [
        [
          "a create",
          (length) =>
            MetricSettings.forCreate({
              ...defaultMetricSettings("metric-1", "org-1"),
              displayOptions: options(length),
            }),
        ],
        [
          "an update",
          (length) =>
            makeSettings().updateDetails({
              displayOptions: { [field]: options(length)[field] },
            }),
        ],
        [
          "a display update",
          (length) => makeSettings().updateDisplayOptions(options(length)),
        ],
      ];

      it.each(writes)("is at most 64 characters on %s", (_name, write) => {
        expect(() => write(64)).not.toThrow();
        const error = refusalOf(() => write(65));
        expect(error.message).toBe(
          "A display option must be at most 64 characters",
        );
      });
    },
  );

  // ADR-0159: a mark belongs to one goal, which is its type, its value and its dates.
  describe("the mark of an achieved goal", () => {
    const achieved = () => makeSettings({ ...ALL_ON, isAchieved: true });

    it("is set while goals are on", () => {
      const settings = makeSettings({ ...ALL_ON });
      settings.markAchieved();
      expect(settings.isAchieved).toBe(true);
    });

    it("is refused while goals are off", () => {
      const settings = makeSettings();
      expect(() => settings.markAchieved()).toThrow(ValidationError);
      expect(() => settings.markAchieved()).toThrow("goalEnabled: true");
      expect(settings.isAchieved).toBe(false);
    });

    it.each<[string, UpdateMetricSettingsProps]>([
      ["another type", { goalType: "incremental" }],
      ["another value", { goalValue: 200 }],
      ["another start", { startDate: MID_MAY, deadlineDate: DEADLINE }],
      ["another deadline", { startDate: START, deadlineDate: LATER }],
      ["the time frame turned off", { timeFrameEnabled: false }],
      ["goals turned off", { goalEnabled: false }],
    ])("goes away with %s", (_label, update) => {
      const settings = achieved();
      settings.updateDetails(update);
      expect(settings.isAchieved).toBe(false);
    });

    it("goes away with a time frame turned on", () => {
      const settings = makeSettings({
        ...ALL_ON,
        timeFrameEnabled: false,
        startDate: null,
        deadlineDate: null,
        isAchieved: true,
      });
      settings.updateDetails({ startDate: START, deadlineDate: DEADLINE });
      expect(settings.isAchieved).toBe(false);
    });

    it.each<[string, UpdateMetricSettingsProps]>([
      ["the same goal sent again", { ...ALL_ON }],
      // The column holds a day, so another time of the same day is the same date.
      [
        "another time of the same days",
        {
          startDate: new Date("2024-05-01T09:30:00Z"),
          deadlineDate: new Date("2024-06-01T23:59:00Z"),
        },
      ],
      ["another alert", { alertThresholds: 10 }],
      ["the alert turned off", { alertEnabled: false }],
      ["another display", { displayOptions: { priority: 9 } }],
      ["nothing", {}],
    ])("stays with %s", (_label, update) => {
      const settings = achieved();
      settings.updateDetails(update);
      expect(settings.isAchieved).toBe(true);
    });

    it("stays when an update is refused", () => {
      const settings = achieved();
      expect(() => settings.updateDetails({ goalValue: null })).toThrow(
        ValidationError,
      );
      expect(settings.isAchieved).toBe(true);
    });

    it("goes from a row that held it with goals off, at its next save", () => {
      const settings = makeSettings({ isAchieved: true });
      settings.updateDetails({ alertEnabled: false });
      expect(settings.isAchieved).toBe(false);
    });
  });

  it("updates display options", () => {
    const settings = makeSettings();
    settings.updateDisplayOptions({
      showOnDashboard: false,
      priority: 5,
      chartType: "bar",
      color: "#000",
    });

    expect(settings.snapshot().displayOptions).toEqual({
      showOnDashboard: false,
      priority: 5,
      chartType: "bar",
      color: "#000",
    });
  });
});
