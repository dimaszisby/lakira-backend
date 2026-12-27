import type { AuthUser } from "./AuthUser.js";
import { canInvite, type Membership } from "./Membership.js";

export type InviteRole = "admin" | "member";

export type OrganizationInviteProps = {
  id: string;
  organizationId: string;
  email: string;
  role: InviteRole;
  tokenHash: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  /** Who sent it. Null on an invite from before ADR-0144, which cannot be accepted. */
  invitedByUserId: string | null;
  /** The version of the password the sender's session was opened with (ADR-0144). */
  inviterPasswordVersion: number | null;
  createdAt: Date;
};

export class OrganizationInvite {
  private constructor(private props: OrganizationInviteProps) {}

  static fromPersistence(props: OrganizationInviteProps) {
    return new OrganizationInvite(props);
  }

  get id() {
    return this.props.id;
  }
  get organizationId() {
    return this.props.organizationId;
  }
  get email() {
    return this.props.email;
  }
  get role() {
    return this.props.role;
  }
  get tokenHash() {
    return this.props.tokenHash;
  }
  get expiresAt() {
    return this.props.expiresAt;
  }
  get acceptedAt() {
    return this.props.acceptedAt;
  }
  get invitedByUserId() {
    return this.props.invitedByUserId;
  }
  get inviterPasswordVersion() {
    return this.props.inviterPasswordVersion;
  }
  get createdAt() {
    return this.props.createdAt;
  }

  isExpired(now: Date = new Date()): boolean {
    return this.props.expiresAt.getTime() <= now.getTime();
  }

  isAccepted(): boolean {
    return this.props.acceptedAt !== null;
  }

  /**
   * An invite works only while its sender could still send it (ADR-0144): they exist, their
   * password is the one their session was opened with, and their role here may invite. One
   * rule, for accepting an invite and for listing the ones that wait (ADR-0152).
   */
  senderMayStillInvite(
    sender: AuthUser | null,
    membership: Membership | null,
  ): boolean {
    return (
      this.props.invitedByUserId !== null &&
      sender?.passwordVersion === this.props.inviterPasswordVersion &&
      membership !== null &&
      canInvite(membership.role)
    );
  }
}
