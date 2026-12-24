import { defineListCursor } from "@/shared/utils/list-cursor.js";
import type { MembershipPosition } from "../../domain/repositories/MembershipRepository.js";

/**
 * The `after` of the organization lists: the last membership a page read (api-tooling-residuals
 * D-09), by the codec of every list (ADR-0112). Both lists have the one order, so no `sort`
 * parameter. A codec of their own took any text `new Date()` reads, year 0 included (#421).
 */
const membershipCursor = defineListCursor({
  sorts: ["joinedAt"],
  fields: { joinedAt: "date" },
  keyOf: () => "joinedAt",
});

export const encodeMembershipCursor = (position: MembershipPosition): string =>
  membershipCursor.encode({
    sort: "joinedAt",
    id: position.id,
    joinedAt: position.joinedAt.toISOString(),
  });

/** The position, or null for a value the API did not write: the query schema's 400. */
export const decodeMembershipCursor = (
  raw: string,
): MembershipPosition | null => {
  const cursor = membershipCursor.decode(raw);
  return cursor?.joinedAt
    ? { joinedAt: new Date(cursor.joinedAt), id: cursor.id }
    : null;
};
