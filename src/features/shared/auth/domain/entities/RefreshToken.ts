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
      familyId?: string;
      organizationId?: string | null;
      ttlDays?: number;
      userAgent?: string | null;
      ip?: string | null;
    },
  ) {
    const now = new Date();
    const ttlDays = opts.ttlDays ?? 30;
    const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);

    return new RefreshToken({
      id: crypto.randomUUID(),
      userId,
      organizationId: opts.organizationId ?? null,
      familyId: opts.familyId ?? crypto.randomUUID(),
      tokenHash,
      issuedAt: now,
      expiresAt,
      revokedAt: null,
      replacedById: null,
      userAgent: opts.userAgent ?? null,
      ip: opts.ip ?? null,
      passwordVersion: opts.passwordVersion,
    });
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
