import { z } from "zod";
import { ZodMessages } from "@/constants/zod/zod-messages.js";
import {
  zUsername,
  zEmail,
  zNewPassword,
  zPassword,
  zPasswordConfirmation,
  zPublicProfile,
  zUUID,
} from "@/constants/zod/zod-rules.js";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";

extendZodWithOpenApi(z);

/** The proof a credential change, or ending a session, asks for (ADR-0098, ADR-0131). */
/** For every route that asks for it before it acts, the organization ones included. */
export const zCurrentPassword = z
  .string()
  .min(1, { message: ZodMessages.user.currentPasswordRequired });

export const createUserBody = z
  .object({
    username: zUsername,
    email: zEmail,
    password: zNewPassword,
    passwordConfirmation: zPasswordConfirmation,
    isPublicProfile: zPublicProfile,
  })
  .refine((data) => data.password === data.passwordConfirmation, {
    message: ZodMessages.user.passwordMismatch,
    path: ["passwordConfirmation"],
  });

// Credentials have their own routes (credential-changes D-01). The two keys are
// named here only to refuse them: left out, Zod would drop them, and a client
// sending one would read a 200 for a change that never happened.
export const updateUserBody = z
  .object({
    // Any string here: UpdateProfile applies the handle rule only when the name
    // changes, so a username from before the rule can be sent back as it is
    // (#311, ADR-0101).
    username: z.string().optional(),
    isPublicProfile: zPublicProfile.optional(),
    email: z.unknown().optional(),
    password: z.unknown().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.password !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: ZodMessages.user.passwordChangedElsewhere,
      });
    }
    if (data.email !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["email"],
        message: ZodMessages.user.emailNotChangedHere,
      });
    }
  });

export const changePasswordBody = z
  .object({
    currentPassword: zCurrentPassword,
    password: zNewPassword,
    passwordConfirmation: zPasswordConfirmation,
  })
  .refine((data) => data.password === data.passwordConfirmation, {
    message: ZodMessages.user.passwordMismatch,
    path: ["passwordConfirmation"],
  });

export const changeEmailBody = z.object({
  currentPassword: zCurrentPassword,
  email: zEmail,
});

export const confirmEmailChangeBody = z.object({
  token: z
    .string()
    .min(1, { message: ZodMessages.user.emailChangeTokenRequired }),
});

export const loginUserBody = z.object({
  email: zEmail,
  password: zPassword,
});

export const forgotPasswordBody = z.object({
  email: zEmail,
});

export const resetPasswordBody = z
  .object({
    token: z
      .string()
      .min(1, { message: ZodMessages.passwordReset.tokenRequired }),
    password: zNewPassword,
    passwordConfirmation: zPasswordConfirmation,
  })
  .refine((data) => data.password === data.passwordConfirmation, {
    message: ZodMessages.user.passwordMismatch,
    path: ["passwordConfirmation"],
  });

export const verifyEmailBody = z.object({
  token: z
    .string()
    .min(1, { message: ZodMessages.user.verificationTokenRequired })
    .openapi({ example: "some-raw-token-value" }),
});

export const switchOrgBody = z.object({
  organizationId: zUUID,
});

/** The organization to leave: the open one, named so an old page cannot leave another. */
export const leaveOrgBody = z.object({
  organizationId: zUUID,
});

export const sessionIdParam = z.object({ id: zUUID });
export const endSessionBody = z.object({ currentPassword: zCurrentPassword });

export const createUserSchema = { body: createUserBody };
export const updateUserSchema = { body: updateUserBody };
export const changePasswordSchema = { body: changePasswordBody };
export const changeEmailSchema = { body: changeEmailBody };
export const confirmEmailChangeSchema = { body: confirmEmailChangeBody };
export const loginUserSchema = { body: loginUserBody };
export const forgotPasswordSchema = { body: forgotPasswordBody };
export const resetPasswordSchema = { body: resetPasswordBody };
export const verifyEmailSchema = { body: verifyEmailBody };
export const switchOrgSchema = { body: switchOrgBody };
export const leaveOrgSchema = { body: leaveOrgBody };
export const endSessionSchema = {
  params: sessionIdParam,
  body: endSessionBody,
};
export const endOtherSessionsSchema = { body: endSessionBody };
