import {
  RefreshToken,
  type ContinuedSession,
  type SessionLimits,
} from "../../domain/entities/RefreshToken.js";
import { RefreshTokenRepository } from "../../domain/repositories/RefreshTokenRepository.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { clientAddress } from "@/utils/client-ip.js";
import { TokenHasher } from "../ports/TokenHasher.js";

export type IssueRefreshTokenInput = {
  userId: string;
  /**
   * The version of the password this session was opened with: the one verified, or
   * the access token's for a switch (ADR-0109). A refresh refuses a stale one.
   */
  passwordVersion: number;
  /** The session a rotation continues; unset for a sign-in (ADR-0130). */
  continues?: ContinuedSession;
  organizationId?: string | null;
  userAgent?: string | null;
  ip?: string | null;
};

export type IssueRefreshTokenResult = {
  rawToken: string;
  refreshToken: RefreshToken;
};

export class IssueRefreshToken {
  constructor(
    private refreshTokenRepo: RefreshTokenRepository,
    private tokenHasher: TokenHasher,
    private limits: SessionLimits,
  ) {}

  execute(input: IssueRefreshTokenInput): Promise<IssueRefreshTokenResult> {
    return this.issue(input);
  }

  executeInTransaction(
    input: IssueRefreshTokenInput,
    tx: PersistenceTransaction,
  ): Promise<IssueRefreshTokenResult> {
    return this.issue(input, tx);
  }

  private async issue(
    input: IssueRefreshTokenInput,
    tx?: PersistenceTransaction,
  ): Promise<IssueRefreshTokenResult> {
    const rawToken = this.tokenHasher.generate();
    const tokenHash = this.tokenHasher.hash(rawToken);

    const refreshToken = RefreshToken.issue(input.userId, tokenHash, {
      passwordVersion: input.passwordVersion,
      continues: input.continues,
      organizationId: input.organizationId,
      limits: this.limits,
      userAgent: input.userAgent,
      ip: clientAddress(input.ip),
    });

    await this.refreshTokenRepo.save(refreshToken, tx);

    return { rawToken, refreshToken };
  }
}
