import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import {
  OrganizationInvite,
  InviteRole,
} from "../entities/OrganizationInvite.js";

export type CreateOrganizationInviteDTO = {
  organizationId: string;
  email: string;
  role: InviteRole;
  tokenHash: string;
  expiresAt: Date;
  invitedByUserId: string;
  inviterPasswordVersion: number;
};

export interface OrganizationInviteRepository {
  save(
    data: CreateOrganizationInviteDTO,
    tx?: PersistenceTransaction,
  ): Promise<OrganizationInvite>;
  findById(
    id: string,
    tx?: PersistenceTransaction,
  ): Promise<OrganizationInvite | null>;
  findByTokenHash(hash: string): Promise<OrganizationInvite | null>;
  /**
   * Deletes every unaccepted invite for this email, expired or not, matched in any
   * case as the unique index matches: a re-invite replaces it (#249, ADR-0093).
   */
  deletePendingByEmailAndOrg(
    email: string,
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<void>;
  /** Deletes every unaccepted invite this user sent into the organization (ADR-0144). */
  deletePendingSentBy(
    userId: string,
    organizationId: string,
    tx: PersistenceTransaction,
  ): Promise<void>;
  /**
   * The token is minted when the email is sent (durable-invite-email D-02). True when
   * a pending invite now holds it; false when the invite was deleted, replaced or
   * accepted meanwhile, so no link is sent for a token stored nowhere (#319 Y66).
   */
  replaceTokenHash(
    id: string,
    tokenHash: string,
    tx?: PersistenceTransaction,
  ): Promise<boolean>;
  /**
   * Accepts the invite if it is still pending, unexpired and holds this token
   * hash, in one conditional update. True when this call accepted it: of two
   * racing accepts one gets false, and so does an accept whose invite a
   * re-invite deleted, or whose link the sender replaced, meanwhile (#373 Z2).
   */
  spend(
    id: string,
    tokenHash: string,
    now: Date,
    tx?: PersistenceTransaction,
  ): Promise<boolean>;
}
