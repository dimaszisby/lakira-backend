import { ValidationError } from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { EmailVerificationTokenRepository } from "../../domain/repositories/EmailVerificationTokenRepository.js";
import type { TokenHasher } from "../ports/TokenHasher.js";

const INVALID_TOKEN_MESSAGE = "Verification link is invalid or has expired.";

export type VerifyEmailInput = {
  token: string;
};

export type VerifyEmailDeps = {
  now?: () => Date;
};

export class VerifyEmail {
  constructor(
    private userRepo: UserRepository,
    private tokenRepo: EmailVerificationTokenRepository,
    private tx: TransactionPort,
    private linkTokens: TokenHasher,
    private deps: VerifyEmailDeps = {},
  ) {}

  async execute(input: VerifyEmailInput): Promise<void> {
    const now = this.deps.now ? this.deps.now() : new Date();
    const tokenHash = this.linkTokens.hash(input.token);

    const token = await this.tokenRepo.findByTokenHash(tokenHash);
    if (!token || !token.isUsable(now)) {
      throw new ValidationError(INVALID_TOKEN_MESSAGE);
    }

    const user = await this.userRepo.findById(token.userId);
    if (!user) {
      throw new ValidationError(INVALID_TOKEN_MESSAGE);
    }

    user.setEmailVerifiedAt(now);

    // The link is spent last and conditionally, in the transaction that marks
    // the address verified: a racing verification, or a confirmed email change
    // that revoked this link, leaves nothing to spend, and the save rolls back
    // (#373 Z2). Last, so the user row is locked before verification links, as
    // ConfirmEmailChange locks them.
    await this.tx.runInTransaction(async (tx) => {
      await this.userRepo.save(user, tx);
      if (!(await this.tokenRepo.spend(token.id, now, tx))) {
        throw new ValidationError(INVALID_TOKEN_MESSAGE);
      }
    });
  }
}
