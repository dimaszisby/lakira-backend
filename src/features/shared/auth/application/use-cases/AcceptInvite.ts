import {
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import type { OrganizationInvite } from "../../domain/entities/OrganizationInvite.js";
import { canInvite } from "../../domain/entities/Membership.js";
import type { TokenHasher } from "../ports/TokenHasher.js";

export type AcceptInviteInput = {
  rawToken: string;
  userId: string;
};

const GENERIC_ERROR = "Invalid or expired invitation";

export class AcceptInvite {
  constructor(
    private inviteRepo: OrganizationInviteRepository,
    private membershipRepo: MembershipRepository,
    private userRepo: UserRepository,
    private tx: TransactionPort,
    private linkTokens: TokenHasher,
  ) {}

  async execute(input: AcceptInviteInput): Promise<void> {
    const tokenHash = this.linkTokens.hash(input.rawToken);

    const invite = await this.inviteRepo.findByTokenHash(tokenHash);
    if (!invite) {
      throw new ValidationError(GENERIC_ERROR);
    }

    if (invite.isAccepted()) {
      throw new ValidationError(GENERIC_ERROR);
    }

    if (invite.isExpired()) {
      throw new ValidationError(GENERIC_ERROR);
    }

    const user = await this.userRepo.findById(input.userId);
    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (user.email.toLowerCase() !== invite.email.toLowerCase()) {
      throw new ValidationError(GENERIC_ERROR);
    }

    // Spent first, in one conditional update, and the membership created in the
    // same transaction: a re-invite that deleted this invite meanwhile, or a
    // racing accept, leaves nothing to spend, and nothing is created (#373 Z2).
    await this.tx.runInTransaction(async (tx) => {
      if (
        !(await this.inviteRepo.spend(invite.id, tokenHash, new Date(), tx))
      ) {
        throw new ValidationError(GENERIC_ERROR);
      }
      // After the spend, whose lock a removal's delete waits for: what is read here is
      // what the last removal, demotion or password change to commit left (ADR-0144).
      if (!(await this.senderMayStillInvite(invite, tx))) {
        throw new ValidationError(GENERIC_ERROR);
      }

      const existingMembership = await this.membershipRepo.findByUserAndOrg(
        user.id,
        invite.organizationId,
        tx,
      );
      if (existingMembership) return;

      await this.membershipRepo.create(
        {
          userId: user.id,
          organizationId: invite.organizationId,
          role: invite.role,
          status: "active",
        },
        tx,
      );
    });
  }

  /**
   * An invite works only while its sender could still send it (ADR-0144): they exist, their
   * password is the one their session was opened with, and their role here may invite.
   * A removal and a demotion delete the invites they see; this also refuses one that was
   * being saved meanwhile, and one with no sender recorded.
   */
  private async senderMayStillInvite(
    invite: OrganizationInvite,
    tx: PersistenceTransaction,
  ): Promise<boolean> {
    if (!invite.invitedByUserId) return false;

    const sender = await this.userRepo.findById(invite.invitedByUserId, tx);
    if (sender?.passwordVersion !== invite.inviterPasswordVersion) return false;

    const membership = await this.membershipRepo.findByUserAndOrg(
      invite.invitedByUserId,
      invite.organizationId,
      tx,
    );
    return membership !== null && canInvite(membership.role);
  }
}
