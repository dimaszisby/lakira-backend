import { jest } from "@jest/globals";
import {
  IssueRefreshToken,
  type IssueRefreshTokenInput,
} from "@/features/auth/application/use-cases/IssueRefreshToken.js";
import { RefreshTokenRepository } from "@/features/auth/domain/repositories/RefreshTokenRepository.js";
import { TokenHasher } from "@/features/auth/application/ports/TokenHasher.js";

const LIMITS = { unusedDays: 14, totalDays: 30 };
const DAY_MS = 24 * 60 * 60 * 1000;

const build = () => {
  const refreshTokenRepo: jest.Mocked<RefreshTokenRepository> = {
    save: jest
      .fn<RefreshTokenRepository["save"]>()
      .mockResolvedValue(undefined),
    findByTokenHash: jest.fn(),
    findByTokenHashForUpdate: jest.fn(),
    familyStartedAt: jest.fn(),
    revokeFamily: jest.fn(),
    revokeAllForUser: jest.fn(),
    familiesStartedAt: jest.fn(),
    findLiveByUser: jest.fn(),
    findOpenFamilyIds: jest.fn(),
    isFamilyOpen: jest.fn(),
  };
  const tokenHasher: jest.Mocked<TokenHasher> = {
    generate: jest
      .fn<TokenHasher["generate"]>()
      .mockReturnValue("raw-token-abc"),
    hash: jest.fn<TokenHasher["hash"]>().mockReturnValue("hashed-abc"),
  };
  const sut = new IssueRefreshToken(refreshTokenRepo, tokenHasher, LIMITS);
  return { sut, refreshTokenRepo, tokenHasher };
};

describe("IssueRefreshToken use case", () => {
  beforeEach(() => jest.resetAllMocks());

  it("issues a token and persists it", async () => {
    const { sut, refreshTokenRepo, tokenHasher } = build();

    const result = await sut.execute({ userId: "user-1", passwordVersion: 0 });

    expect(tokenHasher.generate).toHaveBeenCalled();
    expect(tokenHasher.hash).toHaveBeenCalledWith("raw-token-abc");
    expect(refreshTokenRepo.save).toHaveBeenCalledTimes(1);
    expect(result.rawToken).toBe("raw-token-abc");
    expect(result.refreshToken.userId).toBe("user-1");
    expect(result.refreshToken.tokenHash).toBe("hashed-abc");
  });

  // ADR-0130: a continued session keeps its family and its end, however it is issued.
  it.each([
    [
      "on its own",
      (sut: IssueRefreshToken, input: IssueRefreshTokenInput) =>
        sut.execute(input),
    ],
    [
      "in a transaction",
      (sut: IssueRefreshToken, input: IssueRefreshTokenInput) =>
        sut.executeInTransaction(input, "fake-tx"),
    ],
  ])("continues a session %s, up to its total limit", async (_label, issue) => {
    const { sut } = build();
    const startedAt = new Date(Date.now() - 29 * DAY_MS);

    const { refreshToken } = await issue(sut, {
      userId: "user-1",
      passwordVersion: 0,
      continues: { familyId: "existing-family", startedAt },
    });

    expect(refreshToken.familyId).toBe("existing-family");
    expect(refreshToken.expiresAt.getTime()).toBe(
      startedAt.getTime() + 30 * DAY_MS,
    );
  });

  it("gives a new session the unused limit", async () => {
    const { sut } = build();

    const { refreshToken } = await sut.execute({
      userId: "user-1",
      passwordVersion: 0,
    });

    expect(refreshToken.expiresAt.getTime()).toBe(
      refreshToken.issuedAt.getTime() + 14 * DAY_MS,
    );
  });

  it("stores userAgent and ip when provided", async () => {
    const { sut } = build();

    const result = await sut.execute({
      userId: "user-1",
      passwordVersion: 0,
      userAgent: "TestAgent",
      ip: "10.0.0.1",
    });

    expect(result.refreshToken.userAgent).toBe("TestAgent");
    expect(result.refreshToken.ip).toBe("10.0.0.1");
  });

  it("saves the token in the transaction it is given", async () => {
    const { sut, refreshTokenRepo } = build();

    const { refreshToken } = await sut.executeInTransaction(
      { userId: "user-1", passwordVersion: 0 },
      "fake-tx",
    );

    expect(refreshTokenRepo.save).toHaveBeenCalledWith(refreshToken, "fake-tx");
  });

  // #435: a forwarded address is taken as sent, so it can be any text.
  it("stores no address for text that is none", async () => {
    const { sut } = build();
    const input = { userId: "user-1", passwordVersion: 0, ip: "B".repeat(60) };

    expect((await sut.execute(input)).refreshToken.ip).toBeNull();
    expect(
      (await sut.executeInTransaction(input, "fake-tx")).refreshToken.ip,
    ).toBeNull();
  });

  // ADR-0109: the token carries the version of the password the session was opened with.
  it("stamps the password version it is given", async () => {
    const { sut } = build();

    const result = await sut.execute({ userId: "user-1", passwordVersion: 3 });

    expect(result.refreshToken.passwordVersion).toBe(3);
  });
});
