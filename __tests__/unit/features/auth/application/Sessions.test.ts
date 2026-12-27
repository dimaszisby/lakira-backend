import { jest } from "@jest/globals";
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import type { TokenHasher } from "@/features/auth/application/ports/TokenHasher.js";
import {
  ListSessions,
  MAX_LISTED_SESSIONS,
} from "@/features/auth/application/queries/ListSessions.js";
import { ConfirmCurrentPassword } from "@/features/auth/application/use-cases/ConfirmCurrentPassword.js";
import { EndOtherSessions } from "@/features/auth/application/use-cases/EndOtherSessions.js";
import { EndSession } from "@/features/auth/application/use-cases/EndSession.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import { RefreshToken } from "@/features/auth/domain/entities/RefreshToken.js";
import type { RefreshTokenRepository } from "@/features/auth/domain/repositories/RefreshTokenRepository.js";
import type { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import logger from "@/utils/logger.js";

/** #469, ADR-0131: the session list, and ending one or all the others. */

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
const LIMITS = { unusedDays: 14, totalDays: 30 };
const INPUT = {
  userId: "user-1",
  callerSessionId: "own",
  rawRefreshToken: "raw",
  currentPassword: "OldPassword1!",
};

const makeUser = () =>
  AuthUser.fromPersistence({
    id: "user-1",
    email: "user@example.com",
    username: "tester",
    passwordHash: "hash",
    passwordVersion: 3,
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const makeToken = (familyId: string, issuedAt = daysAgo(1)) =>
  RefreshToken.fromPersistence({
    id: `token-of-${familyId}`,
    userId: "user-1",
    organizationId: "org-1",
    familyId,
    tokenHash: `hash-of-${familyId}`,
    issuedAt,
    expiresAt: new Date(Date.now() + DAY_MS),
    revokedAt: null,
    replacedById: null,
    userAgent: `agent-of-${familyId}`,
    ip: "203.0.113.7",
    passwordVersion: 3,
  });

const build = () => {
  const repo = {
    findByTokenHash: jest
      .fn<RefreshTokenRepository["findByTokenHash"]>()
      .mockResolvedValue(makeToken("own")),
    findLiveByUser: jest
      .fn<RefreshTokenRepository["findLiveByUser"]>()
      .mockResolvedValue([]),
    familiesStartedAt: jest
      .fn<RefreshTokenRepository["familiesStartedAt"]>()
      .mockResolvedValue(new Map()),
    findOpenFamilyIds: jest
      .fn<RefreshTokenRepository["findOpenFamilyIds"]>()
      .mockResolvedValue(["other-1", "own", "other-2"]),
    isFamilyOpen: jest
      .fn<RefreshTokenRepository["isFamilyOpen"]>()
      .mockResolvedValue(true),
    revokeFamily: jest
      .fn<RefreshTokenRepository["revokeFamily"]>()
      .mockResolvedValue(undefined),
  };
  const users = {
    findById: jest
      .fn<UserRepository["findById"]>()
      .mockResolvedValue(makeUser()),
  };
  const hasher = {
    hash: jest.fn<TokenHasher["hash"]>().mockReturnValue("hashed"),
  };
  const confirm = {
    execute: jest
      .fn<ConfirmCurrentPassword["execute"]>()
      .mockResolvedValue(undefined),
  };
  let transactions = 0;
  const tx: TransactionPort = {
    runInTransaction: (fn) => fn(`tx-${(transactions += 1)}`),
  };
  const args = {
    repo: repo as unknown as RefreshTokenRepository,
    users: users as unknown as UserRepository,
    hasher: hasher as unknown as TokenHasher,
    confirm: confirm as unknown as ConfirmCurrentPassword,
  };
  return {
    repo,
    users,
    hasher,
    confirm,
    listSessions: new ListSessions(args.repo, args.users, args.hasher, LIMITS),
    endSession: new EndSession(args.repo, args.users, args.confirm, tx),
    endOthers: new EndOtherSessions(
      args.repo,
      args.users,
      args.hasher,
      args.confirm,
      tx,
    ),
  };
};

const wrongPassword = new ValidationError("Current password is incorrect", {
  field: "currentPassword",
});

let info: jest.SpiedFunction<typeof logger.info>;
beforeEach(() => {
  info = jest.spyOn(logger, "info").mockImplementation(() => logger);
});
afterEach(() => jest.restoreAllMocks());

describe("ListSessions", () => {
  it("describes each session by its family, and marks the caller's", async () => {
    const { listSessions, repo, hasher } = build();
    const own = makeToken("own", daysAgo(1));
    const other = makeToken("other", daysAgo(2));
    repo.findLiveByUser.mockResolvedValue([own, other]);
    const started = daysAgo(9);
    repo.familiesStartedAt.mockResolvedValue(
      new Map([
        ["own", started],
        ["other", daysAgo(2)],
      ]),
    );

    const sessions = await listSessions.execute(INPUT);

    expect(hasher.hash).toHaveBeenCalledWith("raw");
    expect(repo.findLiveByUser).toHaveBeenCalledWith("user-1", {
      passwordVersion: 3,
      now: expect.any(Date),
      limit: MAX_LISTED_SESSIONS,
      firstFamilyId: "own",
    });
    expect(sessions).toEqual([
      {
        id: "own",
        startedAt: started.toISOString(),
        lastUsedAt: own.issuedAt.toISOString(),
        userAgent: "agent-of-own",
        isCurrent: true,
      },
      expect.objectContaining({ id: "other", isCurrent: false }),
    ]);
  });

  it("looks no cookie up when there is none, and marks nothing", async () => {
    const { listSessions, repo } = build();
    repo.findLiveByUser.mockResolvedValue([makeToken("own")]);

    const [session] = await listSessions.execute({ userId: "user-1" });

    expect(repo.findByTokenHash).not.toHaveBeenCalled();
    expect(session!.isCurrent).toBe(false);
  });

  it.each([
    ["unused for the limit", daysAgo(14), daysAgo(14)],
    ["past its total, though just used", daysAgo(0), daysAgo(30)],
  ])("leaves out a session %s", async (_label, issuedAt, startedAt) => {
    const { listSessions, repo } = build();
    repo.findLiveByUser.mockResolvedValue([makeToken("old", issuedAt)]);
    repo.familiesStartedAt.mockResolvedValue(new Map([["old", startedAt]]));

    expect(await listSessions.execute(INPUT)).toEqual([]);
  });

  it("answers not found for a user who is gone", async () => {
    const { listSessions, users } = build();
    users.findById.mockResolvedValue(null);

    await expect(listSessions.execute(INPUT)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("EndSession", () => {
  const input = { ...INPUT, sessionId: "other-1" };

  it("ends the family in a transaction, and logs ids only", async () => {
    const { endSession, repo, confirm } = build();

    await endSession.execute(input);

    // Counted for the caller's session, not the one it ends (ADR-0148).
    expect(confirm.execute).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "own" }),
    );
    expect(repo.isFamilyOpen).toHaveBeenCalledWith("other-1", "user-1");
    expect(repo.revokeFamily).toHaveBeenCalledWith("other-1", "tx-1");
    expect(info).toHaveBeenCalledWith("auth.sessions.revoked", {
      userId: "user-1",
      familyId: "other-1",
      reason: "ended_by_user",
    });
  });

  it("ends nothing for a wrong password, and does not say whether the id exists", async () => {
    const { endSession, repo, confirm } = build();
    confirm.execute.mockRejectedValue(wrongPassword);

    await expect(endSession.execute(input)).rejects.toBe(wrongPassword);
    expect(repo.isFamilyOpen).not.toHaveBeenCalled();
    expect(repo.revokeFamily).not.toHaveBeenCalled();
  });

  it("answers not found for a family that is not the user's, or has ended", async () => {
    const { endSession, repo } = build();
    repo.isFamilyOpen.mockResolvedValue(false);

    await expect(endSession.execute(input)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(repo.revokeFamily).not.toHaveBeenCalled();
  });

  it("answers not found for a user who is gone", async () => {
    const { endSession, users, confirm } = build();
    users.findById.mockResolvedValue(null);

    await expect(endSession.execute(input)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(confirm.execute).not.toHaveBeenCalled();
  });
});

describe("EndOtherSessions", () => {
  it("ends each other family in a transaction of its own, and never the caller's", async () => {
    const { endOthers, repo, confirm } = build();

    await endOthers.execute(INPUT);

    expect(confirm.execute).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "own" }),
    );
    expect(repo.isFamilyOpen).toHaveBeenCalledWith("own", "user-1");
    expect(repo.revokeFamily.mock.calls).toEqual([
      ["other-1", "tx-1"],
      ["other-2", "tx-2"],
    ]);
    expect(info).toHaveBeenCalledWith("auth.sessions.revoked", {
      userId: "user-1",
      reason: "others_ended_by_user",
      count: 2,
    });
  });

  it.each([
    ["is unknown", null, true],
    ["is another user's, or of a session that ended", makeToken("own"), false],
  ])(
    "refuses a cookie that %s, spending no password attempt",
    async (_label, token, open) => {
      const { endOthers, repo, confirm } = build();
      repo.findByTokenHash.mockResolvedValue(token);
      repo.isFamilyOpen.mockResolvedValue(open);

      await expect(endOthers.execute(INPUT)).rejects.toBeInstanceOf(
        UnauthorizedError,
      );
      expect(confirm.execute).not.toHaveBeenCalled();
      expect(repo.revokeFamily).not.toHaveBeenCalled();
    },
  );

  it("ends nothing for a wrong password", async () => {
    const { endOthers, repo, confirm } = build();
    confirm.execute.mockRejectedValue(wrongPassword);

    await expect(endOthers.execute(INPUT)).rejects.toBe(wrongPassword);
    expect(repo.revokeFamily).not.toHaveBeenCalled();
  });

  it("answers not found for a user who is gone", async () => {
    const { endOthers, users } = build();
    users.findById.mockResolvedValue(null);

    await expect(endOthers.execute(INPUT)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});
