import { jest } from "@jest/globals";
import { MakeOwner } from "@/features/auth/application/use-cases/MakeOwner.js";
import type { ConfirmCurrentPassword } from "@/features/auth/application/use-cases/ConfirmCurrentPassword.js";
import type { ScheduleAccountNotice } from "@/features/auth/application/use-cases/ScheduleAccountNotice.js";
import type { MembershipRepository } from "@/features/auth/domain/repositories/MembershipRepository.js";
import type { UserRepository } from "@/features/auth/domain/repositories/UserRepository.js";
import { AuthUser } from "@/features/auth/domain/entities/AuthUser.js";
import {
  Membership,
  type MembershipRole,
  type MembershipStatus,
} from "@/features/auth/domain/entities/Membership.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";

const membership = (
  userId: string,
  role: MembershipRole,
  status: MembershipStatus = "active",
) =>
  Membership.fromPersistence({
    id: `mem-${userId}`,
    userId,
    organizationId: "org-1",
    role,
    status,
    joinedAt: new Date(),
  });

const CALLER = AuthUser.fromPersistence({
  id: "caller",
  email: "caller@example.com",
  username: "caller",
  passwordHash: "hash",
  isPublicProfile: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
});

const INPUT = {
  membershipId: "mem-target",
  organizationId: "org-1",
  actorRole: "owner",
  actorUserId: "caller",
  callerSessionId: "session-1",
  currentPassword: "right",
};

const build = () => {
  const calls: string[] = [];
  const membershipRepo = {
    findOwnersForUpdate: jest.fn<MembershipRepository["findOwnersForUpdate"]>(
      async () => {
        calls.push("lock owners");
        return [membership("caller", "owner"), membership("other", "owner")];
      },
    ),
    findById: jest.fn<MembershipRepository["findById"]>(async () => {
      calls.push("read membership");
      return membership("target", "member");
    }),
    save: jest.fn<MembershipRepository["save"]>(async (saved) => {
      calls.push("save");
      return saved;
    }),
  };
  const userRepo = {
    findById: jest.fn<UserRepository["findById"]>(async () => CALLER),
  };
  const confirm = {
    execute: jest.fn<ConfirmCurrentPassword["execute"]>(async () => {
      calls.push("confirm password");
    }),
  };
  const notices = {
    execute: jest.fn<ScheduleAccountNotice["execute"]>(async () => {
      calls.push("notice");
    }),
  };
  const tx = {
    runInTransaction: jest.fn(async (work: (tx: unknown) => unknown) => {
      const result = await work("fake-tx");
      calls.push("commit");
      return result;
    }),
  };
  const sut = new MakeOwner(
    membershipRepo as unknown as MembershipRepository,
    userRepo as unknown as UserRepository,
    confirm as unknown as ConfirmCurrentPassword,
    notices as unknown as ScheduleAccountNotice,
    tx as unknown as TransactionPort,
  );
  return { sut, calls, membershipRepo, userRepo, confirm, notices, tx };
};

// #464, ADR-0154.
describe("MakeOwner", () => {
  it("confirms the password, locks the owners, promotes, and tells everyone after the commit", async () => {
    const { sut, calls, membershipRepo, confirm, notices } = build();

    await sut.execute(INPUT);

    expect(confirm.execute).toHaveBeenCalledWith({
      user: CALLER,
      sessionId: "session-1",
      currentPassword: "right",
    });
    expect(membershipRepo.findOwnersForUpdate).toHaveBeenCalledWith(
      "org-1",
      "fake-tx",
    );
    expect(membershipRepo.findById).toHaveBeenCalledWith(
      "mem-target",
      "fake-tx",
    );
    const [saved, tx] = membershipRepo.save.mock.calls[0];
    expect({ id: saved.id, role: saved.role, tx }).toEqual({
      id: "mem-target",
      role: "owner",
      tx: "fake-tx",
    });
    expect(calls).toEqual([
      "confirm password",
      "lock owners",
      "read membership",
      "save",
      "commit",
      "notice",
      "notice",
      "notice",
    ]);
    expect(notices.execute.mock.calls.map(([job]) => job)).toEqual([
      { userId: "target", notice: "made_owner" },
      { userId: "caller", notice: "owner_added" },
      { userId: "other", notice: "owner_added" },
    ]);
  });

  it("refuses a caller who is not an owner before it counts a password", async () => {
    const { sut, confirm, tx } = build();

    await expect(
      sut.execute({ ...INPUT, actorRole: "admin" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect(confirm.execute).not.toHaveBeenCalled();
    expect(tx.runInTransaction).not.toHaveBeenCalled();
  });

  it("changes nothing on a wrong password", async () => {
    const { sut, confirm, notices, tx } = build();
    confirm.execute.mockRejectedValue(new ValidationError("wrong"));

    await expect(sut.execute(INPUT)).rejects.toThrow("wrong");
    expect(tx.runInTransaction).not.toHaveBeenCalled();
    expect(notices.execute).not.toHaveBeenCalled();
  });

  it("refuses a caller whose account is gone", async () => {
    const { sut, userRepo, confirm } = build();
    userRepo.findById.mockResolvedValue(null);

    await expect(sut.execute(INPUT)).rejects.toMatchObject({
      kind: "not_found",
    });
    expect(confirm.execute).not.toHaveBeenCalled();
  });

  it("refuses a caller who stopped being an owner meanwhile", async () => {
    const { sut, membershipRepo, notices } = build();
    membershipRepo.findOwnersForUpdate.mockResolvedValue([
      membership("other", "owner"),
    ]);

    await expect(sut.execute(INPUT)).rejects.toMatchObject({
      kind: "forbidden",
    });
    expect(membershipRepo.save).not.toHaveBeenCalled();
    expect(notices.execute).not.toHaveBeenCalled();
  });

  it.each([
    ["does not exist", null, "org-1"],
    ["is another organization's", membership("target", "member"), "org-2"],
    ["was removed", membership("target", "member", "removed"), "org-1"],
  ])(
    "answers not found for a membership that %s",
    async (_case, found, organizationId) => {
      const { sut, membershipRepo, notices } = build();
      membershipRepo.findById.mockResolvedValue(found);

      await expect(
        sut.execute({ ...INPUT, organizationId }),
      ).rejects.toMatchObject({ kind: "not_found" });
      expect(membershipRepo.save).not.toHaveBeenCalled();
      expect(notices.execute).not.toHaveBeenCalled();
    },
  );

  it("does nothing, and tells nobody, for someone who is an owner already", async () => {
    const { sut, membershipRepo, notices } = build();
    membershipRepo.findById.mockResolvedValue(membership("other", "owner"));

    await sut.execute(INPUT);

    expect(membershipRepo.save).not.toHaveBeenCalled();
    expect(notices.execute).not.toHaveBeenCalled();
  });
});
