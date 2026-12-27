import { Request, Response } from "express";
import { env } from "@/config/envManager.js";
import { APP_SHORT_NAME } from "@/config/app-name.js";
import { successResponse } from "@/utils/response-formatter.js";
import catchAsync from "@/utils/catch-async.js";
import AppError from "@/utils/AppError.js";
import { runInBackground, runInRequest } from "@/utils/background-tasks.js";
import { toUserResponseDTO } from "./dto.js";
import type { AuthFeature } from "../../feature.js";
import { AuthRequest } from "@/types/request.context.js";
import { assertAuthenticated } from "@/utils/auth-guards.js";
import { pickValidated } from "@/shared/middleware/validated.js";
import {
  createUserBody,
  forgotPasswordBody,
  loginUserBody,
  resetPasswordBody,
  updateUserBody,
  changePasswordBody,
  changeEmailBody,
  confirmEmailChangeBody,
  verifyEmailBody,
  switchOrgBody,
  leaveOrgBody,
  sessionIdParam,
  endSessionBody,
} from "./schema.zod.js";
import { z } from "zod";

const REFRESH_COOKIE_NAME = `${APP_SHORT_NAME}_refresh`;
// The auth routes, not /auth/refresh alone: a browser sends the cookie only where
// its path allows, and logout revokes by the cookie it receives (ADR-0096).
const REFRESH_COOKIE_PATH = "/api/v1/auth";

const setRefreshCookie = (
  res: Response,
  session: { rawRefreshToken: string; refreshExpiresAt: Date },
) => {
  res.cookie(REFRESH_COOKIE_NAME, session.rawRefreshToken, {
    httpOnly: true,
    secure: env.NODE_ENV === "production" || env.NODE_ENV === "staging",
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
    // What is left of the token's own life, so the cookie never outlasts the session
    // (ADR-0130).
    maxAge: Math.max(0, session.refreshExpiresAt.getTime() - Date.now()),
  });
};

const clearRefreshCookie = (res: Response) => {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.NODE_ENV === "production" || env.NODE_ENV === "staging",
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
  });
};

const pickCreateUser = pickValidated(z.object({ body: createUserBody }));
const pickLoginUser = pickValidated(z.object({ body: loginUserBody }));
const pickUpdateUser = pickValidated(z.object({ body: updateUserBody }));
const pickChangePassword = pickValidated(
  z.object({ body: changePasswordBody }),
);
const pickChangeEmail = pickValidated(z.object({ body: changeEmailBody }));
const pickConfirmEmailChange = pickValidated(
  z.object({ body: confirmEmailChangeBody }),
);
const pickForgotPassword = pickValidated(
  z.object({ body: forgotPasswordBody }),
);
const pickResetPassword = pickValidated(z.object({ body: resetPasswordBody }));
const pickVerifyEmail = pickValidated(z.object({ body: verifyEmailBody }));
const pickSwitchOrg = pickValidated(z.object({ body: switchOrgBody }));
const pickLeaveOrg = pickValidated(z.object({ body: leaveOrgBody }));
const pickEndSession = pickValidated(
  z.object({ params: sessionIdParam, body: endSessionBody }),
);
const pickEndOtherSessions = pickValidated(z.object({ body: endSessionBody }));

const FORGOT_PASSWORD_RESPONSE =
  "If an account exists for that email, we've sent reset instructions.";
const RESEND_VERIFICATION_RESPONSE =
  "If your email is unverified, we sent a fresh verification link.";

const register = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const {
      body: {
        email,
        username,
        password,
        passwordConfirmation,
        isPublicProfile,
      },
    } = pickCreateUser(req);
    const result = await feature.registerUser.execute({
      email,
      username,
      password,
      passwordConfirmation,
      isPublicProfile,
      userAgent: req.headers["user-agent"] ?? null,
      ip: req.ip ?? null,
    });

    // Queued for the worker, or sent in process after the response (ADR-0067).
    await feature.scheduleEmailVerification.execute({
      userId: result.user.id,
      reason: "register",
    });

    setRefreshCookie(res, result);

    successResponse(
      res,
      201,
      { token: result.token, user: toUserResponseDTO(result.user) },
      "User created successfully",
    );
  });

const login = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const {
      body: { email, password },
    } = pickLoginUser(req);

    const result = await feature.loginUser.execute({
      email,
      password,
      userAgent: req.headers["user-agent"] ?? null,
      ip: req.ip ?? null,
    });

    setRefreshCookie(res, result);

    successResponse(res, 200, {
      token: result.token,
      user: toUserResponseDTO(result.user),
    });
  });

const getProfile = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const user = await feature.getProfile.execute(req.user.id);
    successResponse(res, 200, toUserResponseDTO(user));
  });

const updateProfile = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const {
      body: { username, isPublicProfile },
    } = pickUpdateUser(req);
    const updated = await feature.updateProfile.execute({
      userId: req.user.id,
      username,
      isPublicProfile,
    });
    successResponse(
      res,
      200,
      { user: toUserResponseDTO(updated) },
      "Profile updated successfully",
    );
  });

const changePassword = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const {
      body: { currentPassword, password },
    } = pickChangePassword(req);

    const result = await feature.changePassword.execute({
      userId: req.user.id,
      callerSessionId: req.sessionId ?? null,
      organizationId: req.organizationId,
      userAgent: req.headers["user-agent"] ?? null,
      ip: req.ip ?? null,
      currentPassword,
      password,
    });

    // Every other session ended; this one continues on a new cookie (ADR-0097).
    setRefreshCookie(res, result);
    successResponse(
      res,
      200,
      null,
      "Password changed. Other devices have been signed out.",
    );
  });

const changeEmail = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const {
      body: { currentPassword, email },
    } = pickChangeEmail(req);

    const userId = req.user.id;
    const callerSessionId = req.sessionId ?? null;
    // It may send before it answers, so a shutdown waits for it, and for the notice to
    // the old address, which is scheduled last (#392 Q60).
    await runInRequest("email-change", () =>
      feature.requestEmailChange.execute({
        userId,
        callerSessionId,
        currentPassword,
        email,
      }),
    );

    // Accepted, not done: the address changes once the new inbox confirms it (D-02).
    successResponse(
      res,
      202,
      null,
      "Check the new address for a link to confirm the change.",
    );
  });

const confirmEmailChange = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const {
      body: { token },
    } = pickConfirmEmailChange(req);
    await feature.confirmEmailChange.execute({ token });
    successResponse(res, 200, null, "Email changed.");
  });

/**
 * The refresh cookie, or undefined when it is not a non-empty string.
 * cookie-parser reads a value starting "j:" as JSON, so a hand-made cookie can
 * arrive as an object; passed on, it answered 500 (#317 Y8).
 */
const refreshCookie = (req: Request): string | undefined => {
  const value: unknown = req.cookies?.[REFRESH_COOKIE_NAME];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

const refresh = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const rawToken = refreshCookie(req);

    if (!rawToken) {
      throw new AppError("Unauthorized: No refresh token provided", 401);
    }

    const result = await feature.rotateRefreshToken.execute({
      rawToken,
      userAgent: req.headers["user-agent"] ?? null,
      ip: req.ip ?? null,
    });

    setRefreshCookie(res, result);

    successResponse(res, 200, { token: result.accessToken });
  });

const logout = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const rawToken = refreshCookie(req);

    // A failure goes to the error handler with the cookie kept: a 200 told the user a
    // session had ended that a copy of the cookie still refreshed (#435 J3).
    if (rawToken) await feature.revokeRefreshTokenFamily.execute(rawToken);

    clearRefreshCookie(res);
    successResponse(res, 200, null, "Logged out successfully");
  });

const forgotPassword = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const {
      body: { email },
    } = pickForgotPassword(req);
    // The answer comes first: the token writes and the send run only for a
    // registered address, so awaiting them told one from an unknown address by
    // the time taken (#317 Y9, kit D-03). A failure there is logged and reported
    // with no address, never answered; the answer was already the same text for
    // every address.
    runInBackground("password-reset-request", () =>
      feature.requestPasswordReset.execute({ email }),
    );
    successResponse(res, 200, null, FORGOT_PASSWORD_RESPONSE);
  });

const resetPassword = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const {
      body: { token, password, passwordConfirmation },
    } = pickResetPassword(req);
    await feature.resetPassword.execute({
      token,
      password,
      passwordConfirmation,
    });
    successResponse(res, 200, null, "Password has been reset. Please log in.");
  });

const verifyEmail = (feature: AuthFeature) =>
  catchAsync(async (req: Request, res: Response) => {
    const {
      body: { token },
    } = pickVerifyEmail(req);
    await feature.verifyEmail.execute({ token });
    successResponse(res, 200, null, "Email verified successfully.");
  });

const resendVerification = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    await feature.scheduleEmailVerification.execute({
      userId: req.user.id,
      reason: "resend",
    });
    successResponse(res, 200, null, RESEND_VERIFICATION_RESPONSE);
  });

const switchOrg = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const {
      body: { organizationId },
    } = pickSwitchOrg(req);

    // The session the switch rotates: the access token alone mints nothing
    // (ADR-0120, K3 of the dated run of 2026-12-16).
    const rawRefreshToken = refreshCookie(req);
    if (!rawRefreshToken) {
      throw new AppError("Unauthorized: No refresh token provided", 401);
    }

    const result = await feature.switchOrganization.execute({
      userId: req.user.id,
      organizationId,
      // The version this access token holds, so a token from before a password
      // change cannot switch (ADR-0109).
      passwordVersion: req.tokenPasswordVersion ?? 0,
      rawRefreshToken,
      userAgent: req.headers["user-agent"] ?? null,
      ip: req.ip ?? null,
    });

    setRefreshCookie(res, result);

    successResponse(res, 200, { token: result.accessToken });
  });

const leaveOrg = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const {
      body: { organizationId },
    } = pickLeaveOrg(req);

    // A page opened before a switch still shows the other organization.
    if (req.membership.organizationId !== organizationId) {
      throw new AppError(
        "Forbidden: not the organization this session is in",
        403,
      );
    }

    // The session that goes on elsewhere: the access token alone ends nothing (ADR-0155).
    const rawRefreshToken = refreshCookie(req);
    if (!rawRefreshToken) {
      throw new AppError("Unauthorized: No refresh token provided", 401);
    }

    const result = await feature.leaveOrganization.execute({
      userId: req.user.id,
      organizationId,
      passwordVersion: req.tokenPasswordVersion ?? 0,
      rawRefreshToken,
      userAgent: req.headers["user-agent"] ?? null,
      ip: req.ip ?? null,
    });

    setRefreshCookie(res, result);

    successResponse(
      res,
      200,
      { token: result.accessToken },
      "You left the organization",
    );
  });

const listSessions = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const sessions = await feature.listSessions.execute({
      userId: req.user.id,
      rawRefreshToken: refreshCookie(req),
    });
    successResponse(res, 200, { sessions });
  });

const endSession = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const {
      params: { id: sessionId },
      body: { currentPassword },
    } = pickEndSession(req);

    await feature.endSession.execute({
      userId: req.user.id,
      callerSessionId: req.sessionId ?? null,
      sessionId,
      currentPassword,
    });
    successResponse(res, 200, null, "Session ended.");
  });

const endOtherSessions = (feature: AuthFeature) =>
  catchAsync(async (req: AuthRequest, res: Response) => {
    assertAuthenticated(req);
    const {
      body: { currentPassword },
    } = pickEndOtherSessions(req);

    // The session that stays: without it, every session would be an other (ADR-0131).
    const rawRefreshToken = refreshCookie(req);
    if (!rawRefreshToken) {
      throw new AppError("Unauthorized: No refresh token provided", 401);
    }

    await feature.endOtherSessions.execute({
      userId: req.user.id,
      callerSessionId: req.sessionId ?? null,
      rawRefreshToken,
      currentPassword,
    });
    successResponse(res, 200, null, "Other sessions ended.");
  });

/** Every handler, closed over the feature the router hands it (ADR-0072). */
export const createAuthController = (feature: AuthFeature) => ({
  register: register(feature),
  login: login(feature),
  getProfile: getProfile(feature),
  updateProfile: updateProfile(feature),
  changePassword: changePassword(feature),
  changeEmail: changeEmail(feature),
  confirmEmailChange: confirmEmailChange(feature),
  refresh: refresh(feature),
  logout: logout(feature),
  forgotPassword: forgotPassword(feature),
  resetPassword: resetPassword(feature),
  verifyEmail: verifyEmail(feature),
  resendVerification: resendVerification(feature),
  switchOrg: switchOrg(feature),
  leaveOrg: leaveOrg(feature),
  listSessions: listSessions(feature),
  endSession: endSession(feature),
  endOtherSessions: endOtherSessions(feature),
});
