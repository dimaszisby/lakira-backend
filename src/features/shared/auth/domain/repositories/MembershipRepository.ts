import {
  Membership,
  MembershipRole,
  MembershipStatus,
} from "../entities/Membership.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export type CreateMembershipDTO = {
  userId: string;
  organizationId: string;
  role: MembershipRole;
  status?: MembershipStatus;
};

/** Where a page of memberships ended, in `joinedAt, id` order (api-tooling-residuals D-09). */
export type MembershipPosition = { joinedAt: Date; id: string };

export type MembershipPageRequest = {
  limit: number;
  after?: MembershipPosition;
};

export type MembershipPage = {
  items: Membership[];
  /** The last row read, when more follow; null on the last page. */
  next: MembershipPosition | null;
};

export interface MembershipRepository {
  findById(id: string, tx?: PersistenceTransaction): Promise<Membership | null>;
  findByUserAndOrg(
    userId: string,
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<Membership | null>;
  findDefaultByUser(
    userId: string,
    tx?: PersistenceTransaction,
  ): Promise<Membership | null>;
  /** A user's active memberships, a page at a time. */
  findActivePageByUser(
    userId: string,
    page: MembershipPageRequest,
  ): Promise<MembershipPage>;
  /** An organization's memberships, any status, a page at a time. */
  findPageByOrganization(
    organizationId: string,
    page: MembershipPageRequest,
  ): Promise<MembershipPage>;
  /** The active memberships these users hold in the organization. */
  findActiveByUsers(
    userIds: string[],
    organizationId: string,
  ): Promise<Membership[]>;
  /**
   * An organization's active owners, holding their rows until `tx` ends. Taken before
   * the membership is read, so two owners who act on each other at once go one after the
   * other, and the second sees what the first did (#389). The caller must still be among
   * them: they may have lost the role while their request was on its way (ADR-0154).
   */
  findOwnersForUpdate(
    organizationId: string,
    tx: PersistenceTransaction,
  ): Promise<Membership[]>;
  create(
    data: CreateMembershipDTO,
    tx?: PersistenceTransaction,
  ): Promise<Membership>;
  save(
    membership: Membership,
    tx?: PersistenceTransaction,
  ): Promise<Membership>;
  delete(id: string, tx?: PersistenceTransaction): Promise<void>;
}
