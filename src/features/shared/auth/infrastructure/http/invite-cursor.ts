import { defineListCursor } from "@/shared/utils/list-cursor.js";
import type { InvitePosition } from "../../domain/repositories/OrganizationInviteRepository.js";

/**
 * The `after` of `GET /organizations/{id}/invites`: the last invite a page read, by the
 * codec of every list (ADR-0112). One order, so no `sort` parameter.
 */
const inviteCursor = defineListCursor({
  sorts: ["createdAt"],
  fields: { createdAt: "date" },
  keyOf: () => "createdAt",
});

export const encodeInviteCursor = (position: InvitePosition): string =>
  inviteCursor.encode({
    sort: "createdAt",
    id: position.id,
    createdAt: position.createdAt.toISOString(),
  });

/** The position, or null for a value the API did not write: the query schema's 400. */
export const decodeInviteCursor = (raw: string): InvitePosition | null => {
  const cursor = inviteCursor.decode(raw);
  return cursor?.createdAt
    ? { createdAt: new Date(cursor.createdAt), id: cursor.id }
    : null;
};
