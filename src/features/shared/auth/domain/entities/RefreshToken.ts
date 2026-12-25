import crypto from "node:crypto";
import { ConflictError } from "@/shared/domain/errors/DomainError.js";

export type RefreshTokenProps = {
  id: string;
  userId: string;
  organizationId: string | null;
  familyId: string;
  tokenHash: string;
  issuedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  userAgent: string | null;
  ip: string | null;
  /** The user's password version when the token was issued (ADR-0109). Absent reads as 0. */
  passwordVersion?: number;
};

/** How long a session may last (ADR-0130): `REFRESH_TOKEN_TTL_DAYS` and `SESSION_MAX_DAYS`. */
export type SessionLimits = {
  /** Days a session may go without a refresh. */
  unusedDays: number;
  /** Days from the sign-in, however much the session is used. */
  totalDays: number;
};

/**
 * The session a new token continues. Its start comes with its family, so a rotation
 * cannot restart the count by leaving it out.
 */
export type ContinuedSession = { familyId: string; startedAt: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

/** How much of a `User-Agent` a session keeps: its column takes this length. */
export const USER_AGENT_MAX_LENGTH = 512;

export class RefreshToken {
  private constructor(private props: RefreshTokenProps) {}

  static fromPersistence(props: RefreshTokenProps) {
    return new RefreshToken(props);
  }

  static issue(
    userId: string,
    tokenHash: string,
    opts: {
      /** The version of the password the session was opened with (ADR-0109). */
      passwordVersion: number;
      limits: SessionLimits;
      /** Unset for a sign-in, which starts a session of its own. */
      continues?: ContinuedSession;
      organizationId?: string | null;
      userAgent?: string | null;
      ip?: string | null;
    },
  ) {
    const now = new Date();
    const expiresAt = RefreshToken.endOf(
      now,
      opts.continues?.startedAt ?? now,
      opts.limits,
    );

    return new RefreshToken({
      id: crypto.randomUUID(),
      userId,
      organizationId: opts.organizationId ?? null,
      familyId: opts.continues?.familyId ?? crypto.randomUUID(),
      tokenHash,
      issuedAt: now,
      expiresAt,
      revokedAt: null,
      replacedById: null,
      // The client writes it, at any length (#435 J4).
      userAgent: opts.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
      ip: opts.ip ?? null,
      passwordVersion: opts.passwordVersion,
    });
  }

  /** When a token stops refreshing: the earlier of the session's two limits (ADR-0130). */
  static endOf(
    issuedAt: Date,
    sessionStartedAt: Date,
    limits: SessionLimits,
  ): Date {
    return new Date(
      Math.min(
        issuedAt.getTime() + limits.unusedDays * DAY_MS,
        sessionStartedAt.getTime() + limits.totalDays * DAY_MS,
      ),
    );
  }

  get id() {
    return this.props.id;
  }
  get userId() {
    return this.props.userId;
  }
  get organizationId() {
    return this.props.organizationId;
  }
  get familyId() {
    return this.props.familyId;
  }
  get tokenHash() {
    return this.props.tokenHash;
  }
  get issuedAt() {
    return this.props.issuedAt;
  }
  get expiresAt() {
    return this.props.expiresAt;
  }
  get revokedAt() {
    return this.props.revokedAt;
  }
  get replacedById() {
    return this.props.replacedById;
  }
  get passwordVersion() {
    return this.props.passwordVersion ?? 0;
  }
  get userAgent() {
    return this.props.userAgent;
  }
  get ip() {
    return this.props.ip;
  }

  isRevoked(): boolean {
    return this.props.revokedAt !== null;
  }

  isExpired(now: Date = new Date()): boolean {
    return this.props.expiresAt.getTime() <= now.getTime();
  }

  /**
   * Whether the session's limits have run out, judged by today's settings and not by the
   * stored `expiresAt` alone: a token from before a limit was set, or lowered, was stored
   * with a later one.
   */
  isPastLimits(
    sessionStartedAt: Date,
    limits: SessionLimits,
    now: Date = new Date(),
  ): boolean {
    const end = RefreshToken.endOf(
      this.props.issuedAt,
      sessionStartedAt,
      limits,
    );
    return end.getTime() <= now.getTime();
  }

  markRevoked(now: Date = new Date()) {
    this.props.revokedAt = now;
  }

  replaceWith(newId: string) {
    if (this.props.replacedById !== null) {
      throw new ConflictError("RefreshToken already replaced");
    }
    this.props.replacedById = newId;
  }
}
