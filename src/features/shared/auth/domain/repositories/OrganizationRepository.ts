import { Organization } from "../entities/Organization.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";

export type CreateOrganizationDTO = {
  name: string;
  slug: string;
};

export interface OrganizationRepository {
  /** Pass `tx` inside a transaction: a job holds one connection (ADR-0077). */
  findById(
    id: string,
    tx?: PersistenceTransaction,
  ): Promise<Organization | null>;
  findByIds(ids: string[]): Promise<Organization[]>;
  create(
    data: CreateOrganizationDTO,
    tx?: PersistenceTransaction,
  ): Promise<Organization>;
}
