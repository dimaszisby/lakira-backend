import { jest } from "@jest/globals";
import type { Response, NextFunction } from "express";
import type { AuthRequest } from "@/types/request.context.js";
import { APP_SHORT_NAME } from "@/config/app-name.js";
import type { buildAuthFeature } from "@/features/auth/feature.js";

type ControllerModule =
  typeof import("@/features/auth/infrastructure/http/controller.js");
type Handlers = ReturnType<ControllerModule["createAuthController"]>;
let register: Handlers["register"];
let login: Handlers["login"];
let getProfile: Handlers["getProfile"];
let updateProfile: Handlers["updateProfile"];
let changePassword: Handlers["changePassword"];
let changeEmail: Handlers["changeEmail"];
let confirmEmailChange: Handlers["confirmEmailChange"];
let logout: Handlers["logout"];
let verifyEmail: Handlers["verifyEmail"];
let resendVerification: Handlers["resendVerification"];
let switchOrg: Handlers["switchOrg"];
let leaveOrg: Handlers["leaveOrg"];
let createAuthController: ControllerModule["createAuthController"];

type AuthFeature = ReturnType<typeof buildAuthFeature>;
type AsyncMock = jest.MockedFunction<(...args: any[]) => Promise<any>>;

const registerExecute: AsyncMock = jest.fn();
const loginExecute: AsyncMock = jest.fn();
const getProfileExecute: AsyncMock = jest.fn();
const updateProfileExecute: AsyncMock = jest.fn();
const changePasswordExecute: AsyncMock = jest.fn();
const requestEmailChangeExecute: AsyncMock = jest.fn();
const confirmEmailChangeExecute: AsyncMock = jest.fn();
const rotateRefreshTokenExecute: AsyncMock = jest.fn();
const revokeRefreshTokenFamilyExecute: AsyncMock = jest.fn();
const scheduleEmailVerificationExecute: AsyncMock = jest.fn(
  async () => undefined,
) as unknown as AsyncMock;
const verifyEmailExecute: AsyncMock = jest.fn();
const switchOrganizationExecute: AsyncMock = jest.fn();
const leaveOrganizationExecute: AsyncMock = jest.fn();

const assertAuthenticatedMock = jest.fn();

jest.mock("@/utils/auth-guards.js", () => ({
  assertAuthenticated: assertAuthenticatedMock,
}));

const reportErrorMock = jest.fn();
jest.mock("@/utils/error-report.js", () => ({ reportError: reportErrorMock }));

const loadController = async () => {
  const controller =
    await import("@/features/auth/infrastructure/http/controller.js");
  createAuthController = controller.createAuthController;
};

const buildFeatureMocks = (): AuthFeature =>
  ({
    registerUser: { execute: registerExecute },
    loginUser: { execute: loginExecute },
    getProfile: { execute: getProfileExecute },
    updateProfile: { execute: updateProfileExecute },
    changePassword: { execute: changePasswordExecute },
    requestEmailChange: { execute: requestEmailChangeExecute },
    confirmEmailChange: { execute: confirmEmailChangeExecute },
    rotateRefreshToken: { execute: rotateRefreshTokenExecute },
    revokeRefreshTokenFamily: { execute: revokeRefreshTokenFamilyExecute },
    scheduleEmailVerification: { execute: scheduleEmailVerificationExecute },
    verifyEmail: { execute: verifyEmailExecute },
    switchOrganization: { execute: switchOrganizationExecute },
    leaveOrganization: { execute: leaveOrganizationExecute },
  }) as unknown as AuthFeature;

const res = () =>
  ({
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    cookie: jest.fn(),
    clearCookie: jest.fn(),
    setHeader: jest.fn(),
  }) as unknown as Response;

const next: NextFunction = jest.fn();

beforeAll(async () => {
  await loadController();
  await import("@/utils/auth-guards.js");
});

describe("Auth HTTP controller", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ({
      register,
      login,
      getProfile,
      updateProfile,
      changePassword,
      changeEmail,
      confirmEmailChange,
      logout,
      verifyEmail,
      resendVerification,
      switchOrg,
      leaveOrg,
    } = createAuthController(buildFeatureMocks()));
  });

  // #317 Y9 (kit D-03): the answer comes before the work, and the work's failure
  // still reaches Sentry, tagged with no address (review L3).
  describe("forgotPassword", () => {
    const forgot = (execute: AsyncMock) =>
      createAuthController({
        ...buildFeatureMocks(),
        requestPasswordReset: { execute },
      } as unknown as AuthFeature).forgotPassword;

    it("answers 200 before the reset request finishes", async () => {
      let finish!: () => void;
      const execute: AsyncMock = jest.fn(
        () => new Promise<void>((resolve) => (finish = resolve)),
      ) as unknown as AsyncMock;
      const response = res();

      await forgot(execute)(
        { body: { email: "user@example.com" } } as unknown as AuthRequest,
        response,
        next,
      );

      expect(response.status).toHaveBeenCalledWith(200);
      expect(execute).toHaveBeenCalledWith({ email: "user@example.com" });
      finish();
      const { drainBackgroundTasks } =
        await import("@/utils/background-tasks.js");
      await drainBackgroundTasks();
    });

    it("reports a failed reset request to Sentry with no address, and still answers 200", async () => {
      const failure = new Error("database down");
      const execute: AsyncMock = jest.fn(async () => {
        throw failure;
      }) as unknown as AsyncMock;
      const response = res();

      await forgot(execute)(
        { body: { email: "user@example.com" } } as unknown as AuthRequest,
        response,
        next,
      );
      const { drainBackgroundTasks } =
        await import("@/utils/background-tasks.js");
      await drainBackgroundTasks();

      expect(response.status).toHaveBeenCalledWith(200);
      // By the background task alone, and so once (#425 K65).
      expect(reportErrorMock.mock.calls).toEqual([
        [failure, { task: "password-reset-request" }],
      ]);
      expect(JSON.stringify(reportErrorMock.mock.calls)).not.toContain(
        "user@example.com",
      );
    });
  });

  it("registers new users via use case", async () => {
    const user = {
      id: "user-1",
      email: "user@example.com",
      username: "tester",
      isPublicProfile: true,
      passwordHash: "hash",
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    };
    registerExecute.mockResolvedValue({
      token: "jwt",
      user,
      rawRefreshToken: "refresh-raw",
      refreshExpiresAt: new Date(Date.now() + 60_000),
    });

    const req = {
      body: {
        email: "user@example.com",
        username: "tester",
        password: "Password123!",
        passwordConfirmation: "Password123!",
      },
      headers: { "user-agent": "test" },
      ip: "127.0.0.1",
    } as unknown as AuthRequest;

    const response = res();
    await register(req, response, next);
    await new Promise((resolve) => setImmediate(resolve));

    expect(registerExecute).toHaveBeenCalledWith({
      email: "user@example.com",
      username: "tester",
      password: "Password123!",
      passwordConfirmation: "Password123!",
      isPublicProfile: undefined,
      userAgent: "test",
      ip: "127.0.0.1",
    });
    expect(scheduleEmailVerificationExecute).toHaveBeenCalledWith({
      userId: "user-1",
      reason: "register",
    });
    // AC-1: registration sets the refresh cookie, as login does.
    expect(response.cookie).toHaveBeenCalledWith(
      expect.stringContaining("refresh"),
      "refresh-raw",
      expect.objectContaining({ httpOnly: true }),
    );
    // It lasts what is left of the token, a minute here, never longer (ADR-0130).
    const { maxAge } = (response.cookie as jest.Mock).mock.calls[0]![2] as {
      maxAge: number;
    };
    expect(maxAge).toBeLessThanOrEqual(60_000);
    expect(maxAge).toBeGreaterThan(50_000);
    expect(response.status).toHaveBeenCalledWith(201);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        message: "User created successfully",
        data: expect.objectContaining({ token: "jwt" }),
      }),
    );
  });

  it("logs users in via use case", async () => {
    const user = {
      id: "user-1",
      email: "user@example.com",
      username: "tester",
      isPublicProfile: true,
      passwordHash: "hash",
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    };
    loginExecute.mockResolvedValue({
      token: "jwt",
      user,
      rawRefreshToken: "refresh-raw",
      refreshExpiresAt: new Date(Date.now() + 60_000),
    });

    const req = {
      body: { email: "user@example.com", password: "Password123!" },
      headers: { "user-agent": "test" },
      ip: "127.0.0.1",
    } as unknown as AuthRequest;

    const response = res();
    await login(req, response, next);
    await new Promise((resolve) => setImmediate(resolve));

    expect(loginExecute).toHaveBeenCalledWith({
      email: "user@example.com",
      password: "Password123!",
      userAgent: "test",
      ip: "127.0.0.1",
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        data: expect.objectContaining({ token: "jwt" }),
      }),
    );
  });

  it("passes a failed login to the error handler", async () => {
    const { UnauthorizedError } =
      await import("@/shared/domain/errors/DomainError.js");
    const failure = new UnauthorizedError("Invalid email or password");
    loginExecute.mockRejectedValue(failure);

    const req = {
      body: { email: "user@example.com", password: "Password123!" },
      headers: { "user-agent": "test" },
      ip: "127.0.0.1",
    } as unknown as AuthRequest;

    const response = res();
    const errorNext = jest.fn();
    await login(req, response, errorNext);
    await new Promise((resolve) => setImmediate(resolve));

    expect(errorNext).toHaveBeenCalledWith(failure);
  });

  // #320 R7 (ADR-0116): LoginUser counts the attempt and refuses past the lockout; the
  // error handler sets Retry-After. The controller only hands the refusal on.
  it("hands the lockout's refusal to the error handler, setting nothing itself", async () => {
    const { TooManyAttemptsError } =
      await import("@/shared/domain/errors/DomainError.js");
    const refusal = new TooManyAttemptsError(
      "Too many failed login attempts",
      900,
    );
    loginExecute.mockRejectedValueOnce(refusal);

    const req = {
      body: { email: "victim@example.com", password: "Password123!" },
      headers: { "user-agent": "test" },
      ip: "127.0.0.1",
    } as unknown as AuthRequest;

    const response = res();
    const errorNext = jest.fn();
    await login(req, response, errorNext);
    await new Promise((resolve) => setImmediate(resolve));

    expect(response.setHeader).not.toHaveBeenCalled();
    expect(errorNext).toHaveBeenCalledWith(refusal);
  });

  it("returns the authenticated profile", async () => {
    getProfileExecute.mockResolvedValue({
      id: "user-1",
      email: "user@example.com",
      username: "tester",
      isPublicProfile: true,
      passwordHash: "hash",
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });

    const req = {
      user: { id: "user-1" },
      organizationId: "org-1",
      membership: {
        id: "mem-1",
        role: "owner",
        organizationId: "org-1",
        userId: "user-1",
      },
    } as unknown as AuthRequest;

    const response = res();
    await getProfile(req, response, next);

    expect(getProfileExecute).toHaveBeenCalledWith("user-1");
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        data: expect.objectContaining({ id: "user-1" }),
      }),
    );
  });

  const profileUser = {
    id: "user-1",
    email: "new@example.com",
    username: "new",
    isPublicProfile: false,
    passwordHash: "hash",
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };

  const profileRequest = (body: Record<string, unknown>) =>
    ({
      user: { id: "user-1" },
      sessionId: "session-1",
      organizationId: "org-1",
      membership: {
        id: "mem-1",
        role: "owner",
        organizationId: "org-1",
        userId: "user-1",
      },
      headers: { "user-agent": "jest-agent" },
      ip: "203.0.113.7",
      body,
    }) as unknown as AuthRequest;

  it("updates profile using feature use case", async () => {
    updateProfileExecute.mockResolvedValue(profileUser);

    const response = res();
    await updateProfile(
      profileRequest({ username: "new", isPublicProfile: false }),
      response,
      next,
    );

    expect(updateProfileExecute).toHaveBeenCalledWith({
      userId: "user-1",
      username: "new",
      isPublicProfile: false,
    });
    // A profile edit touches no session (credential-changes D-01).
    expect(response.cookie).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Profile updated successfully",
        data: expect.objectContaining({
          user: expect.objectContaining({ id: "user-1" }),
        }),
      }),
    );
  });

  it("changes the password and sets this session's new refresh cookie (ADR-0097)", async () => {
    changePasswordExecute.mockResolvedValue({
      rawRefreshToken: "new-raw-refresh",
      refreshExpiresAt: new Date(Date.now() + 60_000),
    });

    const response = res();
    await changePassword(
      profileRequest({
        currentPassword: "OldPassword1!",
        password: "NewPassword1!",
        passwordConfirmation: "NewPassword1!",
      }),
      response,
      next,
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(changePasswordExecute).toHaveBeenCalledWith({
      userId: "user-1",
      // The session that asks, which its wrong passwords are counted by (ADR-0148).
      callerSessionId: "session-1",
      organizationId: "org-1",
      userAgent: "jest-agent",
      ip: "203.0.113.7",
      currentPassword: "OldPassword1!",
      password: "NewPassword1!",
    });
    expect(response.cookie).toHaveBeenCalledWith(
      expect.stringMatching(/_refresh$/),
      "new-raw-refresh",
      expect.objectContaining({
        httpOnly: true,
        sameSite: "strict",
        path: "/api/v1/auth",
      }),
    );
    expect(response.status).toHaveBeenCalledWith(200);
  });

  // #320 R7 (ADR-0116): ConfirmCurrentPassword counts the attempt and refuses past the
  // limit; the controller hands the refusal on.
  it("hands the credential counter's refusal to the error handler", async () => {
    const { TooManyAttemptsError } =
      await import("@/shared/domain/errors/DomainError.js");
    const refusal = new TooManyAttemptsError(
      "Too many incorrect passwords. Please try again later.",
      900,
    );
    changePasswordExecute.mockRejectedValueOnce(refusal);

    const response = res();
    const errorNext = jest.fn();
    await changePassword(
      profileRequest({
        currentPassword: "guess",
        password: "NewPassword1!",
        passwordConfirmation: "NewPassword1!",
      }),
      response,
      errorNext,
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(response.setHeader).not.toHaveBeenCalled();
    expect(errorNext).toHaveBeenCalledWith(refusal);
  });

  it("asks for an email change with 202 (credential-changes D-02)", async () => {
    requestEmailChangeExecute.mockResolvedValue(undefined);

    const response = res();
    await changeEmail(
      profileRequest({
        currentPassword: "Current1!",
        email: "new@example.com",
      }),
      response,
      next,
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(requestEmailChangeExecute).toHaveBeenCalledWith({
      userId: "user-1",
      callerSessionId: "session-1",
      currentPassword: "Current1!",
      email: "new@example.com",
    });
    expect(response.cookie).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(202);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({ data: null }),
    );
  });

  it("hands an email change's refusal past the shared counter to the error handler", async () => {
    const { TooManyAttemptsError } =
      await import("@/shared/domain/errors/DomainError.js");
    const refusal = new TooManyAttemptsError(
      "Too many incorrect passwords. Please try again later.",
      900,
    );
    requestEmailChangeExecute.mockRejectedValueOnce(refusal);

    const response = res();
    const errorNext = jest.fn();
    await changeEmail(
      profileRequest({ currentPassword: "guess", email: "new@example.com" }),
      response,
      errorNext,
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(response.setHeader).not.toHaveBeenCalled();
    expect(errorNext).toHaveBeenCalledWith(refusal);
  });

  it("confirms an email change without a session", async () => {
    confirmEmailChangeExecute.mockResolvedValue(undefined);

    const response = res();
    await confirmEmailChange(
      { body: { token: "raw-token" } } as unknown as AuthRequest,
      response,
      next,
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(assertAuthenticatedMock).not.toHaveBeenCalled();
    expect(confirmEmailChangeExecute).toHaveBeenCalledWith({
      token: "raw-token",
    });
    expect(response.status).toHaveBeenCalledWith(200);
  });

  it("requires authentication before fetching profile", async () => {
    const response = res();
    const errorNext = jest.fn();

    await getProfile({} as AuthRequest, response, errorNext);

    expect(errorNext).toHaveBeenCalledWith(expect.any(Error));
  });

  it("requires authentication before updating profile", async () => {
    const response = res();
    const errorNext = jest.fn();

    await updateProfile({ body: {} } as AuthRequest, response, errorNext);

    expect(errorNext).toHaveBeenCalledWith(expect.any(Error));
  });

  it("logs out and clears refresh cookie", async () => {
    const response = res();
    const req = { cookies: {}, headers: {} } as unknown as AuthRequest;

    await logout(req, response, next);

    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        message: "Logged out successfully",
        data: null,
      }),
    );
  });

  // #435 J3: a caught failure answered 200 and cleared the cookie of a live session.
  it("passes on a logout that failed, and leaves the cookie", async () => {
    const response = res();
    const failure = new Error("the update was refused");
    const errorNext = jest.fn();
    revokeRefreshTokenFamilyExecute.mockRejectedValueOnce(failure);
    const req = {
      cookies: { [`${APP_SHORT_NAME}_refresh`]: "raw-token" },
      headers: {},
    } as unknown as AuthRequest;

    await logout(req, response, errorNext);
    await new Promise((resolve) => setImmediate(resolve));

    expect(revokeRefreshTokenFamilyExecute).toHaveBeenCalledWith("raw-token");
    expect(errorNext).toHaveBeenCalledWith(failure);
    expect(response.clearCookie).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  });

  it("verifies email via use case and returns 200 with null data", async () => {
    verifyEmailExecute.mockResolvedValue(undefined);

    const req = {
      body: { token: "some-raw-token" },
    } as unknown as AuthRequest;

    const response = res();
    await verifyEmail(req, response, next);

    expect(verifyEmailExecute).toHaveBeenCalledWith({
      token: "some-raw-token",
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        message: "Email verified successfully.",
        data: null,
      }),
    );
  });

  it("schedules the verification email on resend and returns 200", async () => {
    const req = {
      user: { id: "user-1", email: "user@example.com" },
      organizationId: "org-1",
      membership: {
        id: "mem-1",
        role: "owner",
        organizationId: "org-1",
        userId: "user-1",
      },
    } as unknown as AuthRequest;

    const response = res();
    await resendVerification(req, response, next);

    expect(scheduleEmailVerificationExecute).toHaveBeenCalledWith({
      userId: "user-1",
      reason: "resend",
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        message: expect.stringMatching(/unverified/i),
      }),
    );
  });

  it("requires authentication for resend verification", async () => {
    const response = res();
    const errorNext = jest.fn();

    await resendVerification({} as AuthRequest, response, errorNext);

    expect(errorNext).toHaveBeenCalledWith(expect.any(Error));
  });

  it("switches org and returns new access token with refresh cookie", async () => {
    const targetOrgId = "00000000-0000-4000-8000-000000000002";
    switchOrganizationExecute.mockResolvedValue({
      accessToken: "new-jwt",
      rawRefreshToken: "new-refresh",
      refreshExpiresAt: new Date(Date.now() + 60_000),
    });

    const req = {
      user: { id: "user-1" },
      organizationId: "org-1",
      membership: {
        id: "mem-1",
        role: "owner",
        organizationId: "org-1",
        userId: "user-1",
      },
      body: { organizationId: targetOrgId },
      cookies: { [`${APP_SHORT_NAME}_refresh`]: "caller-refresh" },
      headers: { "user-agent": "test" },
      ip: "127.0.0.1",
      tokenPasswordVersion: 3,
    } as unknown as AuthRequest;

    const response = res();
    await switchOrg(req, response, next);

    expect(switchOrganizationExecute).toHaveBeenCalledWith({
      userId: "user-1",
      organizationId: targetOrgId,
      // The access token's version (ADR-0109).
      passwordVersion: 3,
      // The session the switch rotates (ADR-0120).
      rawRefreshToken: "caller-refresh",
      userAgent: "test",
      ip: "127.0.0.1",
    });
    expect(response.cookie).toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        data: expect.objectContaining({ token: "new-jwt" }),
      }),
    );
  });

  // ADR-0120 (K3): the access token alone mints nothing.
  it("answers 401 to a switch with no refresh cookie, before the use case", async () => {
    switchOrganizationExecute.mockClear();
    const req = {
      user: { id: "user-1" },
      organizationId: "org-1",
      membership: {
        id: "mem-1",
        role: "owner",
        organizationId: "org-1",
        userId: "user-1",
      },
      body: { organizationId: "00000000-0000-4000-8000-000000000002" },
      cookies: {},
      headers: {},
      tokenPasswordVersion: 3,
    } as unknown as AuthRequest;
    const response = res();
    const errorNext = jest.fn();

    await switchOrg(req, response, errorNext as unknown as NextFunction);

    expect(errorNext).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 401 }),
    );
    expect(switchOrganizationExecute).not.toHaveBeenCalled();
    expect(response.cookie).not.toHaveBeenCalled();
  });

  it("requires authentication for switch-org", async () => {
    const response = res();
    const errorNext = jest.fn();

    await switchOrg(
      { body: { organizationId: "org-2" } } as unknown as AuthRequest,
      response,
      errorNext,
    );

    expect(errorNext).toHaveBeenCalledWith(expect.any(Error));
  });

  // ADR-0155: leaving moves the session as a switch does.
  describe("leaving an organization", () => {
    const HERE = "00000000-0000-4000-8000-000000000001";
    const ELSEWHERE = "00000000-0000-4000-8000-000000000002";
    const request = (organizationId: string, cookies: object) =>
      ({
        user: { id: "user-1" },
        organizationId: HERE,
        membership: {
          id: "mem-1",
          role: "member",
          organizationId: HERE,
          userId: "user-1",
        },
        body: { organizationId },
        cookies,
        headers: { "user-agent": "test" },
        ip: "127.0.0.1",
        tokenPasswordVersion: 3,
      }) as unknown as AuthRequest;
    const COOKIE = { [`${APP_SHORT_NAME}_refresh`]: "caller-refresh" };

    beforeEach(() => leaveOrganizationExecute.mockReset());

    it("answers the moved session: an access token, and its refresh cookie", async () => {
      leaveOrganizationExecute.mockResolvedValue({
        accessToken: "new-jwt",
        rawRefreshToken: "new-refresh",
        refreshExpiresAt: new Date(Date.now() + 60_000),
      });
      const response = res();

      await leaveOrg(request(HERE, COOKIE), response, next);

      expect(leaveOrganizationExecute).toHaveBeenCalledWith({
        userId: "user-1",
        organizationId: HERE,
        passwordVersion: 3,
        rawRefreshToken: "caller-refresh",
        userAgent: "test",
        ip: "127.0.0.1",
      });
      expect(response.cookie).toHaveBeenCalledWith(
        `${APP_SHORT_NAME}_refresh`,
        "new-refresh",
        expect.objectContaining({ httpOnly: true, path: "/api/v1/auth" }),
      );
      expect(response.status).toHaveBeenCalledWith(200);
      expect(response.json).toHaveBeenCalledWith(
        expect.objectContaining({ data: { token: "new-jwt" } }),
      );
    });

    it.each([
      ["another organization than the open one", ELSEWHERE, COOKIE, 403],
      ["no refresh cookie", HERE, {}, 401],
    ])(
      "refuses %s, before the use case",
      async (_case, organizationId, cookies, statusCode) => {
        const response = res();
        const errorNext = jest.fn();

        await leaveOrg(
          request(organizationId, cookies),
          response,
          errorNext as unknown as NextFunction,
        );

        expect(errorNext).toHaveBeenCalledWith(
          expect.objectContaining({ statusCode }),
        );
        expect(leaveOrganizationExecute).not.toHaveBeenCalled();
        expect(response.cookie).not.toHaveBeenCalled();
      },
    );

    it("requires authentication", async () => {
      const errorNext = jest.fn();

      await leaveOrg(
        { body: { organizationId: HERE } } as unknown as AuthRequest,
        res(),
        errorNext,
      );

      expect(errorNext).toHaveBeenCalledWith(expect.any(Error));
      expect(leaveOrganizationExecute).not.toHaveBeenCalled();
    });
  });
});
