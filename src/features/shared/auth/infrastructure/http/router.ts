import { Router } from "express";
import { createAuthController } from "./controller.js";
import type { AuthFeature } from "../../feature.js";
import { authMiddleware } from "./authMiddleware.js";
import {
  passwordResetEmailRateLimiter,
  passwordResetIpRateLimiter,
  userRateLimiter,
  credentialRateLimiter,
  switchOrgRateLimiter,
  emailVerificationEmailRateLimiter,
  emailVerificationIpRateLimiter,
  registerIpRateLimiter,
  loginRateLimiter,
  authSessionRateLimiter,
  emailChangeRateLimiter,
} from "@/shared/middleware/rate-limiter.js";
import { validate } from "@/shared/middleware/validation.js";
import {
  createUserSchema,
  forgotPasswordSchema,
  loginUserSchema,
  resetPasswordSchema,
  updateUserSchema,
  changePasswordSchema,
  changeEmailSchema,
  confirmEmailChangeSchema,
  verifyEmailSchema,
  switchOrgSchema,
  leaveOrgSchema,
  endSessionSchema,
  endOtherSessionsSchema,
} from "./schema.zod.js";
import { methodNotAllowed } from "@/shared/middleware/method-guard.js";
import { requireJsonObjectBody } from "@/shared/middleware/require-json-object.js";

export const createAuthRouter = (feature: AuthFeature) => {
  const controller = createAuthController(feature);
  const router = Router();

  router.post(
    "/register",
    registerIpRateLimiter,
    requireJsonObjectBody(),
    validate(createUserSchema),
    controller.register,
  );
  router.post(
    "/login",
    loginRateLimiter,
    requireJsonObjectBody(),
    validate(loginUserSchema),
    controller.login,
  );

  router.get("/profile", authMiddleware, controller.getProfile);
  router.put(
    "/profile",
    authMiddleware,
    userRateLimiter,
    requireJsonObjectBody(),
    validate(updateUserSchema),
    controller.updateProfile,
  );
  // Asks for the current password; wrong ones are bounded per session by the
  // credential counter `ConfirmCurrentPassword` reserves from (credential-changes
  // D-01, D-04, ADR-0116), and so are its requests (ADR-0148).
  router.post(
    "/change-password",
    authMiddleware,
    credentialRateLimiter,
    requireJsonObjectBody(),
    validate(changePasswordSchema),
    controller.changePassword,
  );
  // The same proof and counter; it mails an address the caller names, so it has
  // a per-user budget of its own (credential-changes D-01, D-06).
  router.post(
    "/change-email",
    authMiddleware,
    emailChangeRateLimiter,
    requireJsonObjectBody(),
    validate(changeEmailSchema),
    controller.changeEmail,
  );
  // An emailed token and no session, as /verify-email: its per-IP limiter first.
  router.post(
    "/confirm-email-change",
    emailVerificationIpRateLimiter,
    requireJsonObjectBody(),
    validate(confirmEmailChangeSchema),
    controller.confirmEmailChange,
  );
  // Neither has a user to key on: limited by address, apart from login's budget
  // (api-tooling-residuals D-08).
  router.post("/logout", authSessionRateLimiter, controller.logout);
  router.post("/refresh", authSessionRateLimiter, controller.refresh);

  router.post(
    "/forgot-password",
    passwordResetIpRateLimiter,
    requireJsonObjectBody(),
    validate(forgotPasswordSchema),
    passwordResetEmailRateLimiter,
    controller.forgotPassword,
  );
  router.post(
    "/reset-password",
    passwordResetIpRateLimiter,
    requireJsonObjectBody(),
    validate(resetPasswordSchema),
    controller.resetPassword,
  );

  router.post(
    "/verify-email",
    emailVerificationIpRateLimiter,
    requireJsonObjectBody(),
    validate(verifyEmailSchema),
    controller.verifyEmail,
  );

  router.post(
    "/resend-verification",
    authMiddleware,
    emailVerificationIpRateLimiter,
    emailVerificationEmailRateLimiter,
    controller.resendVerification,
  );

  router.post(
    "/switch-org",
    authMiddleware,
    switchOrgRateLimiter,
    requireJsonObjectBody(),
    validate(switchOrgSchema),
    controller.switchOrg,
  );

  // Here, not under /organizations: a browser sends the refresh cookie to /auth alone
  // (ADR-0096), and the session it names goes on elsewhere (ADR-0155).
  router.post(
    "/leave-org",
    authMiddleware,
    switchOrgRateLimiter,
    requireJsonObjectBody(),
    validate(leaveOrgSchema),
    controller.leaveOrg,
  );

  // The caller's sessions (ADR-0131). Ending one asks for the current password, as a
  // credential change does, and counts wrong ones with it. Limited per session, so none
  // can keep another from ending it (ADR-0148).
  router.get(
    "/sessions",
    authMiddleware,
    credentialRateLimiter,
    controller.listSessions,
  );
  router.post(
    "/sessions/end-others",
    authMiddleware,
    credentialRateLimiter,
    requireJsonObjectBody(),
    validate(endOtherSessionsSchema),
    controller.endOtherSessions,
  );
  router.post(
    "/sessions/:id/end",
    authMiddleware,
    credentialRateLimiter,
    requireJsonObjectBody(),
    validate(endSessionSchema),
    controller.endSession,
  );

  router.all("/register", methodNotAllowed(["POST"]));
  router.all("/login", methodNotAllowed(["POST"]));
  router.all("/profile", methodNotAllowed(["GET", "PUT"]));
  router.all("/change-password", methodNotAllowed(["POST"]));
  router.all("/change-email", methodNotAllowed(["POST"]));
  router.all("/confirm-email-change", methodNotAllowed(["POST"]));
  router.all("/logout", methodNotAllowed(["POST"]));
  router.all("/refresh", methodNotAllowed(["POST"]));
  router.all("/forgot-password", methodNotAllowed(["POST"]));
  router.all("/reset-password", methodNotAllowed(["POST"]));
  router.all("/verify-email", methodNotAllowed(["POST"]));
  router.all("/resend-verification", methodNotAllowed(["POST"]));
  router.all("/switch-org", methodNotAllowed(["POST"]));
  router.all("/leave-org", methodNotAllowed(["POST"]));
  router.all("/sessions", methodNotAllowed(["GET"]));
  router.all("/sessions/end-others", methodNotAllowed(["POST"]));
  router.all("/sessions/:id/end", methodNotAllowed(["POST"]));

  return router;
};
