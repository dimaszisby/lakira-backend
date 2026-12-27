import { ForbiddenError } from "@/shared/domain/errors/DomainError.js";
import { canInvite } from "../../domain/entities/Membership.js";
import type { InviteRole } from "../../domain/entities/OrganizationInvite.js";
import type { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import type {
  InvitePageRequest,
  InvitePosition,
  OrganizationInviteRepository,
} from "../../domain/repositories/OrganizationInviteRepository.js";
import type { UserRepository } from "../../domain/repositories/UserRepository.js";

export type WaitingInviteDTO = {
  inviteId: string;
  email: string;
  role: InviteRole;
  invitedBy: { userId: string; username: string };
  createdAt: string;
  expiresAt: string;
};

export type ListWaitingInvitesInput = {
  organizationId: string;
  actorRole: string;
  page: InvitePageRequest;
};

export class ListWaitingInvites {
  constructor(
    private inviteRepo: OrganizationInviteRepository,
    private membershipRepo: MembershipRepository,
    private userRepo: UserRepository,
  ) {}

  // Only invites that can still be accepted (ADR-0152). One whose sender changed their
  // password stays stored until it expires, and is left out here, so a page can be
  // shorter than its limit; `next` follows the last invite read, so none is skipped.
  async execute({
    organizationId,
    actorRole,
    page,
  }: ListWaitingInvitesInput): Promise<{
    invites: WaitingInviteDTO[];
    next: InvitePosition | null;
  }> {
    if (!canInvite(actorRole)) {
      throw new ForbiddenError(
        "Forbidden: only owner or admin can list invites",
      );
    }

    const { items, next } = await this.inviteRepo.findWaitingPage(
      organizationId,
      page,
      new Date(),
    );

    const senderIds = [
      ...new Set(items.flatMap((invite) => invite.invitedByUserId ?? [])),
    ];
    const [senders, memberships] = await Promise.all([
      this.userRepo.findByIds(senderIds),
      this.membershipRepo.findActiveByUsers(senderIds, organizationId),
    ]);
    const senderOf = new Map(senders.map((user) => [user.id, user]));
    const membershipOf = new Map(memberships.map((m) => [m.userId, m]));

    const invites = items.flatMap((invite): WaitingInviteDTO[] => {
      const senderId = invite.invitedByUserId ?? "";
      const sender = senderOf.get(senderId) ?? null;
      const membership = membershipOf.get(senderId) ?? null;
      if (!sender || !invite.senderMayStillInvite(sender, membership)) {
        return [];
      }
      return [
        {
          inviteId: invite.id,
          email: invite.email,
          role: invite.role,
          invitedBy: { userId: sender.id, username: sender.username },
          createdAt: invite.createdAt.toISOString(),
          expiresAt: invite.expiresAt.toISOString(),
        },
      ];
    });
    return { invites, next };
  }
}
