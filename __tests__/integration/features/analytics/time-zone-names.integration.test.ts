import { QueryTypes } from "sequelize";
import sequelize from "@/config/db.js";
import { RENAMED_TIME_ZONES } from "@/utils/renamed-time-zones.js";
import { databaseTimeZone, isIanaTimeZone } from "@/utils/time-zone.js";

/**
 * #549 (L20). Node and the database each bring a zone list of their own. The Postgres
 * image keeps the older names in a package it does not install, so a name that passed
 * validation answered 500. This asks the real database, and so fails when a new image or
 * a new Node brings a name that only one of them knows.
 */
describe("the time zones a request may name", () => {
  let known: Set<string>;

  beforeAll(async () => {
    const rows = await sequelize.query<{ name: string }>(
      "SELECT name FROM pg_timezone_names",
      { type: QueryTypes.SELECT },
    );
    known = new Set(rows.map(({ name }) => name));
  });

  it("are all known to the database, once translated", () => {
    const accepted = [
      ...Intl.supportedValuesOf("timeZone"),
      ...Object.keys(RENAMED_TIME_ZONES),
      "UTC",
    ].filter(isIanaTimeZone);

    // Both lists are in there: 418 names of Node's and 53 more of ours on Node 24.24.
    expect(accepted.length).toBeGreaterThan(450);
    expect(
      accepted.filter((name) => !known.has(databaseTimeZone(name))),
    ).toEqual([]);
  });
});
