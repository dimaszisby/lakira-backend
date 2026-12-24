import {
  decodeMembershipCursor,
  encodeMembershipCursor,
} from "@/features/shared/auth/infrastructure/http/membership-cursor.js";

const ID = "00000000-0000-4000-8000-000000000001";
const JOINED = "2026-01-01T00:00:00.000Z";

const raw = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** The payload `encodeMembershipCursor` writes, with some of it replaced. */
const forged = (overrides: Record<string, unknown>) => {
  const written = JSON.parse(
    Buffer.from(
      encodeMembershipCursor({ joinedAt: new Date(JOINED), id: ID }),
      "base64url",
    ).toString("utf8"),
  ) as Record<string, unknown>;
  for (const key of Object.keys(overrides)) {
    // A key the codec does not write would make every case below pass for no reason.
    expect(written).toHaveProperty(key);
  }
  return raw({ ...written, ...overrides });
};

// #421: the organization lists had a codec of their own, which took any text `new Date()`
// reads, year 0 included. They use the one the other lists share (ADR-0112, ADR-0137).
describe("the organization lists' cursor", () => {
  it("reads back the position it wrote", () => {
    const position = { joinedAt: new Date(JOINED), id: ID };
    expect(decodeMembershipCursor(encodeMembershipCursor(position))).toEqual(
      position,
    );
  });

  it.each([
    "0000-01-01T00:00:00.000Z",
    "+012345-01-01T00:00:00.000Z",
    "Jan 5 2020",
    "2026-01-01",
    "2026-02-30T00:00:00.000Z",
    5,
    null,
  ])("refuses the date %j", (joinedAt) => {
    expect(decodeMembershipCursor(forged({ joinedAt }))).toBeNull();
  });

  it.each(["1", "not-a-uuid", 5, null])("refuses the id %j", (id) => {
    expect(decodeMembershipCursor(forged({ id }))).toBeNull();
  });

  it("refuses characters base64url does not use, and an over-long value", () => {
    const cursor = encodeMembershipCursor({
      joinedAt: new Date(JOINED),
      id: ID,
    });
    expect(decodeMembershipCursor(`!!${cursor}`)).toBeNull();
    expect(decodeMembershipCursor(`${cursor}=`)).toBeNull();
    expect(decodeMembershipCursor("A".repeat(5000))).toBeNull();
  });

  it.each([[raw([])], [raw(null)], [raw({})], ["QUJD"], [""]])(
    "refuses %j",
    (cursor) => {
      expect(decodeMembershipCursor(cursor)).toBeNull();
    },
  );
});
