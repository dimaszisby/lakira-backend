import {
  decodeInviteCursor,
  encodeInviteCursor,
} from "@/features/shared/auth/infrastructure/http/invite-cursor.js";
import { encodeMembershipCursor } from "@/features/shared/auth/infrastructure/http/membership-cursor.js";

const position = {
  createdAt: new Date("2026-12-27T09:00:00.123Z"),
  id: "00000000-0000-4000-8000-000000000001",
};

// What the codec itself refuses is tested in `membership-cursor.test.ts`: one codec
// serves every list (ADR-0112).
describe("the invites list's cursor", () => {
  it("reads back the position it wrote", () => {
    expect(decodeInviteCursor(encodeInviteCursor(position))).toEqual(position);
  });

  it("refuses the cursor of the members list, and one that is none", () => {
    const members = encodeMembershipCursor({
      joinedAt: position.createdAt,
      id: position.id,
    });

    expect(decodeInviteCursor(members)).toBeNull();
    expect(decodeInviteCursor("not-a-cursor")).toBeNull();
    expect(decodeInviteCursor("")).toBeNull();
  });
});
