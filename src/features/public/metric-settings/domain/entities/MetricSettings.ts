import { ZodMessages } from "@/constants/zod/zod-messages.js";
import { METRIC_DISPLAY_TEXT_RULE } from "@/shared/constants/metric-constraints.js";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import { getUnicodeLength } from "@/shared/utils/text-validation.js";
import { calendarDay, deadlineIsAfterStart } from "../time-frame.js";

export type DisplayOptionsProps = {
  showOnDashboard: boolean;
  priority: number | null;
  chartType: string | null;
  color: string | null;
};

export type MetricSettingsProps = {
  id: string;
  metricId: string;
  isActive: boolean;
  goalEnabled: boolean;
  goalType: "cumulative" | "incremental" | null;
  goalValue: number | null;
  timeFrameEnabled: boolean;
  startDate: Date | null;
  deadlineDate: Date | null;
  alertEnabled: boolean;
  alertThresholds: number | null;
  isAchieved: boolean;
  displayOptions: DisplayOptionsProps;
  createdAt: Date;
  updatedAt: Date;
};

export type UpdateMetricSettingsProps = Partial<
  Pick<
    MetricSettingsProps,
    | "goalEnabled"
    | "goalType"
    | "goalValue"
    | "timeFrameEnabled"
    | "startDate"
    | "deadlineDate"
    | "alertEnabled"
    | "alertThresholds"
    | "isActive"
  >
> & {
  /** Only the fields sent: one left out keeps its value (ADR-0132). */
  displayOptions?: Partial<DisplayOptionsProps>;
};

/** The goal, the time frame and the alert: a flag each, and the values it governs. */
type Goal = Pick<MetricSettingsProps, "goalEnabled" | "goalType" | "goalValue">;
type TimeFrame = Pick<
  MetricSettingsProps,
  "timeFrameEnabled" | "startDate" | "deadlineDate"
>;
type Alert = Pick<MetricSettingsProps, "alertEnabled" | "alertThresholds">;
type Groups = Goal & TimeFrame & Alert;

/** A value sent for what is off would be stored and mean nothing, or be lost unsaid. */
const refuseWhileOff = (
  field: string,
  value: unknown,
  flag: string,
  values: string,
) => {
  if (value === undefined || value === null) return;
  throw new ValidationError(
    `${field} can be set only while ${flag} is true. Send ${flag}: true with ${values}.`,
    { field },
  );
};

/** What is on keeps every value it needs. */
const refuseEmptyWhileOn = (field: string, value: unknown, flag: string) => {
  if (value !== null) return;
  throw new ValidationError(
    `${field} cannot be empty while ${flag} is true. Send ${flag}: false to turn it off.`,
    { field },
  );
};

/*
 * Each group is judged as the row will hold it, not by the fields one request sends
 * (#391 Q42, ADR-0133):
 *
 * - its flag sent as false: its values are cleared, whatever is sent with it;
 * - its flag sent as true: its values come with it, in the same request;
 * - only values sent: they go with the stored flag, and are refused if it is off, or if
 *   what is on would be left without one;
 * - nothing of it sent: it is left alone, so a row stored with a contradiction before
 *   this rule still takes an unrelated update.
 */
const settleGoal = (stored: Goal, sent: Partial<Goal>): Goal => {
  if (sent.goalEnabled === true) {
    if (sent.goalType == null || sent.goalValue == null) {
      throw new ValidationError(
        "goalType and goalValue are required when goalEnabled is true",
      );
    }
    return {
      goalEnabled: true,
      goalType: sent.goalType,
      goalValue: sent.goalValue,
    };
  }

  const off: Goal = { goalEnabled: false, goalType: null, goalValue: null };
  if (sent.goalEnabled === false) return off;
  if (sent.goalType === undefined && sent.goalValue === undefined) {
    return stored;
  }
  if (!stored.goalEnabled) {
    const both = "goalType and goalValue";
    refuseWhileOff("goalType", sent.goalType, "goalEnabled", both);
    refuseWhileOff("goalValue", sent.goalValue, "goalEnabled", both);
    return off;
  }
  const { goalType = stored.goalType, goalValue = stored.goalValue } = sent;
  refuseEmptyWhileOn("goalType", goalType, "goalEnabled");
  refuseEmptyWhileOn("goalValue", goalValue, "goalEnabled");
  return { goalEnabled: true, goalType, goalValue };
};

/** Dates sent without the flag turn the time frame on. */
const settleTimeFrame = (
  stored: TimeFrame,
  sent: Partial<TimeFrame>,
): TimeFrame => {
  const { startDate, deadlineDate } = sent;
  if (sent.timeFrameEnabled === false) {
    return { timeFrameEnabled: false, startDate: null, deadlineDate: null };
  }
  if (
    sent.timeFrameEnabled === undefined &&
    startDate === undefined &&
    deadlineDate === undefined
  ) {
    return stored;
  }
  if (!startDate || !deadlineDate) {
    throw new ValidationError(
      "Valid startDate and deadlineDate required when timeFrameEnabled is true",
    );
  }
  if (!deadlineIsAfterStart(startDate, deadlineDate)) {
    throw new ValidationError(
      "deadlineDate must be on a later day than startDate",
    );
  }
  return { timeFrameEnabled: true, startDate, deadlineDate };
};

const settleAlert = (stored: Alert, sent: Partial<Alert>): Alert => {
  const { alertThresholds } = sent;
  if (sent.alertEnabled === true) {
    if (alertThresholds == null) {
      throw new ValidationError(
        "alertThresholds is required when alertEnabled is true",
      );
    }
    return { alertEnabled: true, alertThresholds };
  }

  const off: Alert = { alertEnabled: false, alertThresholds: null };
  if (sent.alertEnabled === false) return off;
  if (alertThresholds === undefined) return stored;
  if (!stored.alertEnabled) {
    refuseWhileOff(
      "alertThresholds",
      alertThresholds,
      "alertEnabled",
      "alertThresholds",
    );
    return off;
  }
  refuseEmptyWhileOn("alertThresholds", alertThresholds, "alertEnabled");
  return { alertEnabled: true, alertThresholds };
};

/** The three groups alone: what `stored` or `sent` holds besides them is not returned. */
const settleGroups = (stored: Groups, sent: Partial<Groups>): Groups => {
  const goal = settleGoal(stored, sent);
  const timeFrame = settleTimeFrame(stored, sent);
  const alert = settleAlert(stored, sent);
  return {
    goalEnabled: goal.goalEnabled,
    goalType: goal.goalType,
    goalValue: goal.goalValue,
    timeFrameEnabled: timeFrame.timeFrameEnabled,
    startDate: timeFrame.startDate,
    deadlineDate: timeFrame.deadlineDate,
    alertEnabled: alert.alertEnabled,
    alertThresholds: alert.alertThresholds,
  };
};

/**
 * A goal is its type, its value and its dates: 100 km in February is another goal than 100 km in
 * January (ADR-0159). A date is compared by its day, which is all the column holds.
 */
const isSameGoal = (a: Goal & TimeFrame, b: Goal & TimeFrame): boolean => {
  const day = (date: Date | null) => date && calendarDay(date);
  return (
    a.goalEnabled === b.goalEnabled &&
    a.goalType === b.goalType &&
    a.goalValue === b.goalValue &&
    a.timeFrameEnabled === b.timeFrameEnabled &&
    day(a.startDate) === day(b.startDate) &&
    day(a.deadlineDate) === day(b.deadlineDate)
  );
};

/** A chart type and a colour are any text, but short (ADR-0143). */
const refuseLongDisplayText = (display: DisplayOptionsProps) => {
  for (const field of ["chartType", "color"] as const) {
    if (getUnicodeLength(display[field] ?? "") > METRIC_DISPLAY_TEXT_RULE.max) {
      throw new ValidationError(
        ZodMessages.metricSettings.displayOptionTooLong,
        { field: `displayOptions.${field}` },
      );
    }
  }
};

export class MetricSettings {
  private constructor(private props: MetricSettingsProps) {}

  static fromPersistence(props: MetricSettingsProps) {
    return new MetricSettings({ ...props });
  }

  snapshot(): MetricSettingsProps {
    return { ...this.props, displayOptions: { ...this.props.displayOptions } };
  }

  get id() {
    return this.props.id;
  }

  get metricId() {
    return this.props.metricId;
  }

  get isAchieved() {
    return this.props.isAchieved;
  }

  private touch() {
    this.props.updatedAt = new Date();
  }

  /**
   * The values a new row is stored with: what its flags turn off is empty, and what they
   * turn on is complete (ADR-0133). The row's id and dates are the database's.
   */
  static forCreate<
    Values extends Groups & Pick<MetricSettingsProps, "displayOptions">,
  >(values: Values): Values {
    refuseLongDisplayText(values.displayOptions);
    return { ...values, ...settleGroups(values, values) };
  }

  updateDetails(update: UpdateMetricSettingsProps) {
    const { displayOptions, isActive = this.props.isActive } = update;
    const current = this.props.displayOptions;
    const {
      showOnDashboard = current.showOnDashboard,
      priority = current.priority,
      chartType = current.chartType,
      color = current.color,
    } = displayOptions ?? {};
    const display = { showOnDashboard, priority, chartType, color };
    refuseLongDisplayText(display);

    const groups = settleGroups(this.props, update);
    this.props = {
      ...this.props,
      ...groups,
      // The mark goes with the goal it was set on, and there is none while goals are off.
      isAchieved:
        this.props.isAchieved &&
        groups.goalEnabled &&
        isSameGoal(this.props, groups),
      isActive,
      displayOptions: display,
    };
    this.touch();
  }

  markAchieved() {
    if (!this.props.goalEnabled) {
      throw new ValidationError(
        "A goal can be marked achieved only while goalEnabled is true. Send goalEnabled: true with goalType and goalValue first.",
      );
    }
    this.props.isAchieved = true;
    this.touch();
  }

  updateDisplayOptions(display: DisplayOptionsProps) {
    refuseLongDisplayText(display);
    this.props.displayOptions = {
      showOnDashboard: Boolean(display.showOnDashboard),
      priority: display.priority ?? null,
      chartType: display.chartType ?? null,
      color: display.color ?? null,
    };
    this.touch();
  }
}
