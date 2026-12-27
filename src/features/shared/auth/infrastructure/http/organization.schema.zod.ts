import { z } from "zod";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
import { zUUID, zEmail, zQueryInteger } from "@/constants/zod/zod-rules.js";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { decodeInviteCursor } from "./invite-cursor.js";
import { decodeMembershipCursor } from "./membership-cursor.js";
import { zCurrentPassword } from "./schema.zod.js";

extendZodWithOpenApi(z);

export const inviteRoleEnum = z.enum(["admin", "member"]);

export const membershipRoleEnum = z.enum(["owner", "admin", "member"]);

export const createInviteBody = z.object({
  email: zEmail,
  role: inviteRoleEnum.openapi({ example: "member" }),
});

export const acceptInviteBody = z.object({
  token: z
    .string()
    .min(1, { message: ZodMessages.user.invitationTokenRequired })
    .openapi({ example: "some-raw-token-value" }),
});

export const changeMemberRoleBody = z.object({
  role: inviteRoleEnum.openapi({ example: "admin" }),
});

export const makeOwnerBody = z.object({ currentPassword: zCurrentPassword });

export const orgIdParam = z.object({
  id: zUUID,
});

export const membershipIdParam = z.object({
  id: zUUID,
});

export const inviteIdParam = z.object({
  id: zUUID,
});

export const createInviteSchema = {
  body: createInviteBody,
  params: orgIdParam,
};
export const acceptInviteSchema = { body: acceptInviteBody };
export const changeMemberRoleSchema = {
  body: changeMemberRoleBody,
  params: membershipIdParam,
};
export const makeOwnerSchema = {
  body: makeOwnerBody,
  params: membershipIdParam,
};
export const removeMembershipSchema = { params: membershipIdParam };
// The organization lists page by cursor, 100 rows unless asked for fewer
// (api-tooling-residuals D-09, audit X27).
const pageQuery = <Position>(decode: (cursor: string) => Position | null) =>
  z.object({
    limit: zQueryInteger({ min: 1, max: 100 })
      .default(100)
      .openapi({ example: 100, description: "Rows per page, 1 to 100." }),
    after: z
      .string()
      .transform((cursor, ctx) => {
        const position = decode(cursor);
        if (!position) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: ZodMessages.common.invalidCursor,
          });
          return z.NEVER;
        }
        return position;
      })
      .optional()
      .openapi({
        type: "string",
        description: "The `nextCursor` of the previous page.",
      }),
  });
export const membershipPageQuery = pageQuery(decodeMembershipCursor);
export const invitePageQuery = pageQuery(decodeInviteCursor);

export const listMembersSchema = {
  params: orgIdParam,
  query: membershipPageQuery,
};
export const listInvitesSchema = {
  params: orgIdParam,
  query: invitePageQuery,
};
export const cancelInviteSchema = { params: inviteIdParam };
export const listMyOrganizationsSchema = { query: membershipPageQuery };
