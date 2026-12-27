import { randomUUID } from "node:crypto";
import {
  ForbiddenError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { PasswordHasher } from "../ports/PasswordHasher.js";
import { TokenProvider } from "../ports/TokenProvider.js";
import { accessTokenPayload } from "../access-token-payload.js";
import { AuthUser } from "../../domain/entities/AuthUser.js";
import { IssueRefreshToken } from "./IssueRefreshToken.js";
import type { LoginAttemptsPort } from "../ports/LoginAttemptsPort.js";

export type LoginInput = {
  email: string;
  password: string;
  userAgent?: string | null;
  ip?: string | null;
};

export type LoginResult = {
  user: AuthUser;
  token: string;
  rawRefreshToken: string;
  refreshExpiresAt: Date;
};

export class LoginUser {
  constructor(
    private repo: UserRepository,
    private membershipRepo: MembershipRepository,
    private hasher: PasswordHasher,
    private tokenProvider: TokenProvider,
    private issueRefreshToken: IssueRefreshToken,
    private attempts: LoginAttemptsPort,
  ) {}

  async execute(input: LoginInput): Promise<LoginResult> {
    // Counted before it is judged, under the address as it was typed (#386); past
    // the threshold this refuses with no lookup and no password comparison
    // (ADR-0116).
    await this.attempts.reserve(input.email);

    const normalized = input.email.trim().toLowerCase();
    const user = await this.repo.findByEmail(normalized);
    if (!user) {
      // The same bcrypt work as a known address, so the answer's timing does not
      // tell a registered address from an unknown one (#317 Y9, kit D-03).
      try {
        await this.hasher.compare(input.password, await this.dummyHash());
      } catch {
        // The answer is the refusal either way; a failed dummy hash must not
        // turn an unknown address into a 500 (#317 review L2).
      }
      return this.refuse();
    }

    const valid = await this.hasher.compare(input.password, user.passwordHash);
    if (!valid) return this.refuse();

    // A verified password clears the count here, before anything else can fail: a
    // user with no membership, or a session that fails to issue, has guessed nothing
    // wrong.
    await this.attempts.reset(input.email);

    const membership = await this.membershipRepo.findDefaultByUser(user.id);
    if (!membership) {
      throw new ForbiddenError("No active organization membership");
    }

    // The version read in the same row as the hash just verified (ADR-0109): a
    // change that committed since leaves this session unable to refresh.
    const { rawToken, refreshToken } = await this.issueRefreshToken.execute({
      userId: user.id,
      passwordVersion: user.passwordVersion,
      organizationId: membership.organizationId,
      userAgent: input.userAgent,
      ip: input.ip,
    });

    const token = this.tokenProvider.sign(
      accessTokenPayload(
        user,
        membership.organizationId,
        refreshToken.familyId,
      ),
    );

    return {
      user,
      token,
      rawRefreshToken: rawToken,
      refreshExpiresAt: refreshToken.expiresAt,
    };
  }

  /**
   * A hash nobody's password matches, made once by the same hasher, so it costs
   * what a real one does whatever the hasher's rounds are.
   */
  private dummyHash(): Promise<string> {
    this.dummy ??= this.hasher.hash(randomUUID()).catch((error: unknown) => {
      this.dummy = undefined;
      throw error;
    });
    return this.dummy;
  }

  private dummy: Promise<string> | undefined;

  /**
   * A wrong email or password is refused; the attempt was already counted toward
   * the lockout, under the address as it was typed (#386).
   */
  private refuse(): never {
    throw new UnauthorizedError("Invalid email or password");
  }
}
