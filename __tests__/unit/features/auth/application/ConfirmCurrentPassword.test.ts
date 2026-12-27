import { jest } from "@jest/globals";
import {
  TooManyAttemptsError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import { ConfirmCurrentPassword } from "@/features/auth/application/use-cases/ConfirmCurrentPassword.js";
import { PasswordHasher } from "@/features/auth/application/ports/PasswordHasher.js";
import { CredentialAttemptsPort } from "@/features/auth/application/ports/CredentialAttemptsPort.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";

/** Whose count, and which session's (ADR-0148). */
const SUBJECT = { userId: "user-1", sessionId: "session-1" };

const makeUser = () =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "user@example.com",
    username: "tester",
    passwordHash: "stored-hash",
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const build = () => {
  const hasher: jest.Mocked<PasswordHasher> = {
    hash: jest.fn(),
    compare: jest.fn(),
  };
  const attempts: jest.Mocked<CredentialAttemptsPort> = {
    reserve: jest.fn(),
    reset: jest.fn(),
  };
  return {
    sut: new ConfirmCurrentPassword(hasher, attempts),
    hasher,
    attempts,
  };
};

describe("ConfirmCurrentPassword (credential-changes D-01, D-04)", () => {
  beforeEach(() => jest.resetAllMocks());

  it("passes, and clears the session's count, when the password matches", async () => {
    const { sut, hasher, attempts } = build();
    hasher.compare.mockResolvedValue(true);

    await sut.execute({
      user: makeUser(),
      sessionId: "session-1",
      currentPassword: "right",
    });

    expect(hasher.compare).toHaveBeenCalledWith("right", "stored-hash");
    expect(attempts.reset).toHaveBeenCalledWith(SUBJECT);
  });

  // The attempt was reserved before it was judged, so a miss stays counted.
  it("refuses a miss as a 400 on the field, never a 401, and leaves the count", async () => {
    const { sut, hasher, attempts } = build();
    hasher.compare.mockResolvedValue(false);

    const error = await sut
      .execute({
        user: makeUser(),
        sessionId: "session-1",
        currentPassword: "wrong",
      })
      .catch((e) => e);

    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({
      kind: "validation",
      field: "currentPassword",
      message: "Current password is incorrect",
    });
    expect(attempts.reset).not.toHaveBeenCalled();
  });

  // #320 R7 (ADR-0116): the count was the HTTP controller's; the use case takes it.
  it("counts the attempt before it compares", async () => {
    const { sut, hasher, attempts } = build();
    hasher.compare.mockResolvedValue(true);

    await sut.execute({
      user: makeUser(),
      sessionId: "session-1",
      currentPassword: "right",
    });

    expect(attempts.reserve).toHaveBeenCalledWith(SUBJECT);
    expect(attempts.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      hasher.compare.mock.invocationCallOrder[0],
    );
  });

  it("refuses past the limit with no comparison", async () => {
    const { sut, hasher, attempts } = build();
    const refusal = new TooManyAttemptsError("Too many", 900);
    attempts.reserve.mockRejectedValue(refusal);

    await expect(
      sut.execute({
        user: makeUser(),
        sessionId: "session-1",
        currentPassword: "right",
      }),
    ).rejects.toBe(refusal);
    expect(hasher.compare).not.toHaveBeenCalled();
    expect(attempts.reset).not.toHaveBeenCalled();
  });
});
