/**
 * Whether a date falls in years 1 to 9999 in UTC, the range a request date and a list cursor
 * may hold (#421, ADR-0137). Postgres has no year 0, so one answered 500. Past 9999,
 * `toISOString()` writes a sign and six digits, which Postgres refuses and no cursor holds.
 *
 * The date is judged, not its text: an offset can move `0001-01-01` into year 0, and
 * `9999-12-31` into year 10000.
 */
export function isStorableDate(date: Date): boolean {
  if (Number.isNaN(date.getTime())) return false;
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999;
}
