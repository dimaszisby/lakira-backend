import {
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { OrganizationInviteRepository } from "../../domain/repositories/OrganizationInviteRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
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
}
