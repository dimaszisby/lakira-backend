/**
 * A time frame's dates are calendar days: the columns are DATEONLY, so a time of day sent
 * with a date is not stored. The day is the date's UTC day, whatever the host's zone
 * (#371, ADR-0107).
 */
export const calendarDay = (date: Date): string =>
  date.toISOString().slice(0, 10);

/** A deadline is after the start when it falls on a later UTC day. */
export const deadlineIsAfterStart = (start: Date, deadline: Date): boolean =>
  calendarDay(deadline) > calendarDay(start);
