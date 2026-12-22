import { UnauthorizedError } from "@/shared/domain/errors/DomainError.js";
import type { TransactionPort } from "@/shared/application/ports/TransactionPort.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import { TokenHasher } from "../ports/TokenHasher.js";

export class RevokeRefreshTokenFamily {
  constructor(
    private refreshTokenRepo: RefreshTokenRepository,
    private tokenHasher: TokenHasher,
    private tx: TransactionPort,
  ) {}

  async execute(rawToken: string): Promise<void> {
    const tokenHash = this.tokenHasher.hash(rawToken);
    const existing = await this.refreshTokenRepo.findByTokenHash(tokenHash);

    if (!existing) {
      throw new UnauthorizedError("Unauthorized: Invalid refresh token");
    }

    // A rotation in progress commits first, and the token it issued ends too (ADR-0124).
    await this.tx.runInTransaction((tx) =>
      this.refreshTokenRepo.revokeFamily(existing.familyId, tx),
    );
  }
}
