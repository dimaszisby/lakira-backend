import {
  ForbiddenError,
  UnauthorizedError,
} from "@/shared/domain/errors/DomainError.js";
import { UserRepository } from "../../domain/repositories/UserRepository.js";
import { MembershipRepository } from "../../domain/repositories/MembershipRepository.js";
import { PasswordHasher } from "../ports/PasswordHasher.js";
import { TokenProvider } from "../ports/TokenProvider.js";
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
    const normalized = input.email.trim().toLowerCase();
    const user = await this.repo.findByEmail(normalized);
    if (!user) return this.refuse();

    const valid = await this.hasher.compare(input.password, user.passwordHash);
    if (!valid) return this.refuse();

    // The edge counted this attempt before it was judged (#386). A verified password
    // clears the count here, before anything else can fail: a user with no membership,
    // or a session that fails to issue, has guessed nothing wrong.
    await this.attempts.reset(input.email);

    const membership = await this.membershipRepo.findDefaultByUser(user.id);
    if (!membership) {
      throw new ForbiddenError("No active organization membership");
    }

    const token = this.tokenProvider.sign({
      id: user.id,
      email: user.email,
      username: user.username,
      organizationId: membership.organizationId,
      pv: user.passwordVersion,
    });

    // The version read in the same row as the hash just verified (ADR-0109): a
    // change that committed since leaves this session unable to refresh.
    const { rawToken } = await this.issueRefreshToken.execute({
      userId: user.id,
      passwordVersion: user.passwordVersion,
      organizationId: membership.organizationId,
      userAgent: input.userAgent,
      ip: input.ip,
    });

    return { user, token, rawRefreshToken: rawToken };
  }

  /**
   * A wrong email or password is refused; the attempt was already counted toward
   * the lockout at the edge, under the address as it was typed (#386).
   */
  private refuse(): never {
    throw new UnauthorizedError("Invalid email or password");
  }
}
