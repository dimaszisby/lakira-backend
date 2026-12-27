import { LinkTokenCrypto } from "@/features/shared/auth/infrastructure/providers/LinkTokenCrypto.js";
import { jest } from "@jest/globals";
import crypto from "node:crypto";
import { AcceptInvite } from "@/features/auth/application/use-cases/AcceptInvite.js";
import { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";
import { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { OrganizationInvite } from "@/features/auth/domain/entities/OrganizationInvite.js";
import {
  Membership,
  type MembershipRole,
} from "@/features/auth/domain/entities/Membership.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";

const RAW_TOKEN = "test-raw-token-value";
const TOKEN_HASH = crypto.createHash("sha256").update(RAW_TOKEN).digest("hex");

const NOW = new Date("2030-06-01T00:00:00Z");
const FUTURE = new Date("2030-06-08T00:00:00Z");
const PAST = new Date("2020-01-01T00:00:00Z");

const makeInvite = (
  overrides: Partial<{
    expiresAt: Date;
    acceptedAt: Date | null;
    invitedByUserId: string | null;
    inviterPasswordVersion: number | null;
  }> = {},
) =>
  OrganizationInvite.fromPersistence({
    id: "invite-1",
    organizationId: "org-1",
    email: "user@example.com",
    role: "member",
    tokenHash: TOKEN_HASH,
    expiresAt: overrides.expiresAt ?? FUTURE,
    acceptedAt: overrides.acceptedAt ?? null,
    invitedByUserId: "user-sender",
    inviterPasswordVersion: 2,
    createdAt: NOW,
    ...overrides,
  });

const makeUser = (email = "user@example.com") =>
  AuthUser.fromPersistence({
    id: "user-1",
    email,
    username: "tester",
    passwordHash: "hash",
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const makeSender = (passwordVersion = 2) =>
  AuthUser.fromPersistence({
    id: "user-sender",
    email: "sender@example.com",
    username: "sender",
    passwordHash: "hash",
    passwordVersion,
    isPublicProfile: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  });

const makeMembership = (
  overrides: Partial<{ userId: string; role: MembershipRole }> = {},
) =>
  Membership.fromPersistence({
    id: "mem-1",
    userId: "user-1",
    organizationId: "org-1",
    role: "member",
    status: "active",
    joinedAt: new Date(),
    ...overrides,
  });

type People = {
  invitee: AuthUser | null;
  sender?: AuthUser | null;
  inviteeMembership?: Membership | null;
  senderMembership?: Membership | null;
};

/** Who the repositories find: by default, a sender who is still an admin. */
const found = (
  {
    userRepo,
    membershipRepo,
  }: Pick<ReturnType<typeof build>, "userRepo" | "membershipRepo">,
  {
    invitee,
    sender = makeSender(),
    inviteeMembership = null,
    senderMembership = makeMembership({ userId: "user-sender", role: "admin" }),
  }: People,
) => {
  userRepo.findById.mockImplementation(async (id) =>
    id === "user-sender" ? sender : invitee,
  );
  membershipRepo.findByUserAndOrg.mockImplementation(async (userId) =>
    userId === "user-sender" ? senderMembership : inviteeMembership,
  );
};

const build = () => {
  const inviteRepo: jest.Mocked<OrganizationInviteRepository> = {
    save: jest.fn(),
    findById: jest.fn(),
    findByTokenHash: jest.fn(),
    deletePendingByEmailAndOrg: jest.fn(),
    deletePendingSentBy: jest.fn(),
    findWaitingPage: jest.fn(),
    cancel: jest.fn(),
    replaceTokenHash: jest.fn(async () => true),
    spend: jest.fn(),
  };
  const membershipRepo: jest.Mocked<MembershipRepository> = {
    findById: jest.fn(),
    findByUserAndOrg: jest.fn(),
    findDefaultByUser: jest.fn(),
    findActivePageByUser: jest.fn(),
    findPageByOrganization: jest.fn(),
    findActiveByUsers: jest.fn(),
    countOwnersForUpdate: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };
  const userRepo: jest.Mocked<UserRepository> = {
    existsByEmail: jest.fn(),
    existsByUsername: jest.fn(),
    findById: jest.fn(),
    findByIdForUpdate: jest.fn(),
    findByIds: jest.fn(),
    findByEmail: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };
  const tx = {
    runInTransaction: jest.fn().mockImplementation((fn: any) => fn("fake-tx")),
  } as unknown as jest.Mocked<TransactionPort>;
  const sut = new AcceptInvite(
    inviteRepo,
    membershipRepo,
    userRepo,
    tx,
    linkTokens,
  );
  return { sut, inviteRepo, membershipRepo, userRepo, tx };
};

const linkTokens = new LinkTokenCrypto();

describe("AcceptInvite", () => {
  beforeEach(() => jest.resetAllMocks());

  it("spends the invite, then creates the membership, in one transaction", async () => {
    const { sut, inviteRepo, membershipRepo, userRepo, tx } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(makeInvite());
    found({ userRepo, membershipRepo }, { invitee: makeUser() });
    membershipRepo.create.mockResolvedValue(makeMembership());
    inviteRepo.spend.mockResolvedValue(true);

    await sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" });

    expect(inviteRepo.findByTokenHash).toHaveBeenCalledWith(TOKEN_HASH);
    expect(tx.runInTransaction).toHaveBeenCalledTimes(1);
    expect(inviteRepo.spend).toHaveBeenCalledWith(
      "invite-1",
      TOKEN_HASH,
      expect.any(Date),
      "fake-tx",
    );
    expect(membershipRepo.findByUserAndOrg).toHaveBeenCalledWith(
      "user-1",
      "org-1",
      "fake-tx",
    );
    expect(membershipRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        organizationId: "org-1",
        role: "member",
        status: "active",
      }),
      "fake-tx",
    );
    expect(inviteRepo.spend.mock.invocationCallOrder[0]).toBeLessThan(
      membershipRepo.create.mock.invocationCallOrder[0],
    );
  });

  // #373 Z2: a re-invite deleted the invite, or a racing accept spent it,
  // between the lookup and the spend.
  it("throws generic 400 and creates nothing when the spend finds nothing", async () => {
    const { sut, inviteRepo, membershipRepo, userRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(makeInvite());
    userRepo.findById.mockResolvedValue(makeUser());
    inviteRepo.spend.mockResolvedValue(false);

    await expect(
      sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" }),
    ).rejects.toMatchObject({
      kind: "validation",
      message: "Invalid or expired invitation",
    });
    expect(membershipRepo.findByUserAndOrg).not.toHaveBeenCalled();
    expect(membershipRepo.create).not.toHaveBeenCalled();
  });

  // ADR-0144: the invite works only while its sender could still send it.
  it("checks the sender after the spend, in the same transaction", async () => {
    const { sut, inviteRepo, membershipRepo, userRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(makeInvite());
    found({ userRepo, membershipRepo }, { invitee: makeUser() });
    inviteRepo.spend.mockResolvedValue(true);

    await sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" });

    expect(userRepo.findById).toHaveBeenLastCalledWith(
      "user-sender",
      "fake-tx",
    );
    expect(membershipRepo.findByUserAndOrg).toHaveBeenCalledWith(
      "user-sender",
      "org-1",
      "fake-tx",
    );
    expect(inviteRepo.spend.mock.invocationCallOrder[0]).toBeLessThan(
      userRepo.findById.mock.invocationCallOrder.at(-1)!,
    );
  });

  it.each<{ sender: string; invite?: OrganizationInvite; people: object }>([
    {
      sender: "is not recorded",
      invite: makeInvite({
        invitedByUserId: null,
        inviterPasswordVersion: null,
      }),
      people: {},
    },
    {
      sender: "has no password version recorded",
      invite: makeInvite({ inviterPasswordVersion: null }),
      people: { sender: makeSender(0) },
    },
    { sender: "is gone", people: { sender: null } },
    { sender: "changed their password", people: { sender: makeSender(3) } },
    { sender: "left the organization", people: { senderMembership: null } },
    {
      sender: "is a member now",
      people: {
        senderMembership: makeMembership({
          userId: "user-sender",
          role: "member",
        }),
      },
    },
  ])(
    "throws the generic 400 and creates nothing when the sender $sender",
    async ({ invite = makeInvite(), people }) => {
      const { sut, inviteRepo, membershipRepo, userRepo } = build();
      inviteRepo.findByTokenHash.mockResolvedValue(invite);
      found({ userRepo, membershipRepo }, { invitee: makeUser(), ...people });
      inviteRepo.spend.mockResolvedValue(true);

      await expect(
        sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" }),
      ).rejects.toMatchObject({
        kind: "validation",
        message: "Invalid or expired invitation",
      });
      expect(membershipRepo.create).not.toHaveBeenCalled();
    },
  );

  it("throws generic 400 for invalid token", async () => {
    const { sut, inviteRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(null);

    await expect(
      sut.execute({ rawToken: "bogus-token", userId: "user-1" }),
    ).rejects.toMatchObject({
      kind: "validation",
      message: "Invalid or expired invitation",
    });
  });

  it("throws generic 400 for already accepted invite", async () => {
    const { sut, inviteRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(
      makeInvite({ acceptedAt: NOW }),
    );

    await expect(
      sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" }),
    ).rejects.toMatchObject({
      kind: "validation",
      message: "Invalid or expired invitation",
    });
  });

  it("throws generic 400 for expired invite", async () => {
    const { sut, inviteRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(
      makeInvite({ expiresAt: PAST }),
    );

    await expect(
      sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" }),
    ).rejects.toMatchObject({
      kind: "validation",
      message: "Invalid or expired invitation",
    });
  });

  it("throws generic 400 when user email does not match invite", async () => {
    const { sut, inviteRepo, userRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(makeInvite());
    userRepo.findById.mockResolvedValue(makeUser("other@example.com"));

    await expect(
      sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" }),
    ).rejects.toMatchObject({
      kind: "validation",
      message: "Invalid or expired invitation",
    });
  });

  it("spends the invite without creating membership if user already a member", async () => {
    const { sut, inviteRepo, membershipRepo, userRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(makeInvite());
    found(
      { userRepo, membershipRepo },
      { invitee: makeUser(), inviteeMembership: makeMembership() },
    );
    inviteRepo.spend.mockResolvedValue(true);

    await sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" });

    expect(membershipRepo.create).not.toHaveBeenCalled();
    expect(inviteRepo.spend).toHaveBeenCalled();
  });

  it("throws 404 when user not found", async () => {
    const { sut, inviteRepo, userRepo } = build();
    inviteRepo.findByTokenHash.mockResolvedValue(makeInvite());
    userRepo.findById.mockResolvedValue(null);

    await expect(
      sut.execute({ rawToken: RAW_TOKEN, userId: "user-1" }),
    ).rejects.toMatchObject({ kind: "not_found" });
  });
});
