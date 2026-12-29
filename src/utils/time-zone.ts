import { RENAMED_TIME_ZONES } from "./renamed-time-zones.js";

/**
 * The time zones a request or `DEFAULT_TZ` may name: an IANA name or `UTC`.
 *
 * `Intl` accepts more, and an offset is the dangerous case: it reads `+07:00` as seven
 * hours east, while Postgres reads it POSIX-style as seven hours west, so a request's
 * range (computed with `Intl`) and its buckets (computed in SQL) used opposite zones
 * (api-tooling-residuals D-01, audit X23).
 */
export const TZ_REGEX = /^([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+|UTC)$/;

/**
 * Names that Node's library keeps and the IANA database has dropped. Postgres refuses the
 * last two, and reads the first kind as a POSIX rule, whose summer time starts and ends on
 * other days than Node's (#549, L20).
 */
const ONLY_NODE_KNOWS =
  /^(SystemV\/.*|US\/Pacific-New|Canada\/East-Saskatchewan)$/i;

export const isIanaTimeZone = (value: string): boolean => {
  if (!TZ_REGEX.test(value) || ONLY_NODE_KNOWS.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const CURRENT_NAMES = new Map(
  Object.entries(RENAMED_TIME_ZONES).map(([older, current]) => [
    older.toLowerCase(),
    current,
  ]),
);

/**
 * The name to give Postgres for a zone `isIanaTimeZone` accepts: the current one, since the
 * database may not know an older one. Any case, as `Intl` and Postgres read names. Every
 * query that takes a caller's zone goes through this.
 */
export const databaseTimeZone = (name: string): string =>
  CURRENT_NAMES.get(name.toLowerCase()) ?? name;
