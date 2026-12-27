import { jest } from "@jest/globals";
import { CancelInvite } from "@/features/auth/application/use-cases/CancelInvite.js";
import type { OrganizationInviteRepository } from "@/features/auth/domain/repositories/OrganizationInviteRepository.js";

const build = (found: boolean) => {
  const cancel = jest.fn(async () => found);
  const sut = new CancelInvite({
    cancel,
  } as unknown as OrganizationInviteRepository);
  return { sut, cancel };
};

const input = { inviteId: "invite-1", organizationId: "org-1" };

describe("CancelInvite", () => {
  it.each(["owner", "admin"])(
    "lets an %s cancel an invite of their organization",
    async (actorRole) => {
      const { sut, cancel } = build(true);

      await sut.execute({ ...input, actorRole });

      expect(cancel).toHaveBeenCalledWith("invite-1", "org-1");
    },
  );

  it("refuses a member before anything is deleted", async () => {
    const { sut, cancel } = build(true);

    await expect(
      sut.execute({ ...input, actorRole: "member" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("answers not found when no waiting invite of the organization has the id", async () => {
    const { sut } = build(false);

    await expect(
      sut.execute({ ...input, actorRole: "owner" }),
    ).rejects.toMatchObject({
      kind: "not_found",
      message: "Invitation not found",
    });
  });
});
