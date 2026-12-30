import { describe, it, expect } from "@jest/globals";
import { RENAMED_TIME_ZONES } from "@/utils/renamed-time-zones.js";
import { databaseTimeZone, isIanaTimeZone } from "@/utils/time-zone.js";

// Kit api-tooling-residuals, D-01 (audit X23). Intl reads "+07:00" as seven hours east,
// Postgres as seven hours west, so an offset gave a request's range and its buckets
// opposite zones. Only a name both read the same way passes.
describe("isIanaTimeZone", () => {
  it.each([
    "Asia/Jakarta",
    "America/Argentina/Buenos_Aires",
    "Etc/GMT-7",
    "UTC",
    "Asia/Calcutta",
    "asia/calcutta",
  ])("accepts %s", (tz) => {
    expect(isIanaTimeZone(tz)).toBe(true);
  });

  it.each([
    ["an offset east", "+07:00"],
    ["an offset west", "-04:00"],
    ["a POSIX rule", "EST5EDT"],
    ["an abbreviation", "GMT"],
    ["a name Intl does not know", "Mars/Olympus_Mons"],
    ["an empty string", ""],
    ["a System V name, which only Node knows", "SystemV/EST5EDT"],
    ["the same in lower case", "systemv/est5edt"],
    ["a US name that only Node knows", "US/Pacific-New"],
    ["a Canadian name that only Node knows", "Canada/East-Saskatchewan"],
  ])("refuses %s", (_name, tz) => {
    expect(isIanaTimeZone(tz)).toBe(false);
  });
});

// #549 (L20). The database image lacks these older names, so a query that named one failed.
describe("databaseTimeZone", () => {
  it.each([
    ["Asia/Calcutta", "Asia/Kolkata"],
    ["asia/calcutta", "Asia/Kolkata"],
    ["US/Eastern", "America/New_York"],
    ["Asia/Jakarta", "Asia/Jakarta"],
    ["UTC", "UTC"],
    ["constructor", "constructor"],
  ])("gives %s as %s", (sent, asked) => {
    expect(databaseTimeZone(sent)).toBe(asked);
  });

  it("never needs a second translation", () => {
    const current = Object.values(RENAMED_TIME_ZONES);
    expect(current.map(databaseTimeZone)).toEqual(current);
  });

  // A wrong entry would answer 200 with another zone's days.
  it.each(Object.entries(RENAMED_TIME_ZONES))(
    "%s keeps the same clock as %s",
    (older, current) => {
      const clock = (timeZone: string) => {
        const format = new Intl.DateTimeFormat("en-US", {
          timeZone,
          dateStyle: "short",
          timeStyle: "long",
        });
        // Every month since 1990: summer time, and the changes of rule since.
        return Array.from({ length: 37 * 12 }, (_, month) =>
          format.format(Date.UTC(1990, month, 1, 12)).replace(/ [^ ]+$/, ""),
        );
      };
      expect(isIanaTimeZone(older)).toBe(true);
      expect(clock(older)).toEqual(clock(current));
    },
  );
});
