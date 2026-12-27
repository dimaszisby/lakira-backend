import { Op, Transaction, type OrderItem, type WhereOptions } from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import { reloadRow } from "@/shared/infrastructure/persistence/reload-row.js";
import type { Membership } from "../../domain/entities/Membership.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import {
  CreateMembershipDTO,
  MembershipPage,
  MembershipPageRequest,
  MembershipRepository,
} from "../../domain/repositories/MembershipRepository.js";
import { toDomainMembership } from "../mappers/MembershipMapper.js";
import { oldestFirst } from "./oldest-first.js";

// Oldest membership first. `id` settles a tie on `joinedAt`, so the default
// organization chosen at login cannot flip (kit deterministic-query-ordering).
const ORDER_BY_JOINED: OrderItem[] = [
  ["joinedAt", "ASC"],
  ["id", "ASC"],
];

const byJoinedAt = oldestFirst("joined_at");

// One page, after `page.after` when given. One row past the limit is read to learn
// whether another page follows.
const findPage = async (
  where: WhereOptions,
  page: MembershipPageRequest,
): Promise<MembershipPage> => {
  const after = page.after
    ? byJoinedAt.after(page.after.joinedAt, page.after.id)
    : {};
  const rows = await models.Membership.findAll({
    where: { [Op.and]: [where, after] },
    order: byJoinedAt.order,
    limit: page.limit + 1,
  });
  const items = rows.slice(0, page.limit).map(toDomainMembership);
  const last = items[items.length - 1];
  return {
    items,
    next:
      rows.length > page.limit && last
        ? { joinedAt: last.joinedAt, id: last.id }
        : null,
  };
};

export class MembershipRepositorySequelize implements MembershipRepository {
  async findById(
    id: string,
    tx?: PersistenceTransaction,
  ): Promise<Membership | null> {
    const row = await models.Membership.findByPk(id, {
      transaction: tx as Transaction | undefined,
    });
    return row ? toDomainMembership(row) : null;
  }

  async findByUserAndOrg(
    userId: string,
    organizationId: string,
    tx?: PersistenceTransaction,
  ): Promise<Membership | null> {
    const row = await models.Membership.findOne({
      where: { userId, organizationId, status: "active" },
      transaction: tx as Transaction | undefined,
    });
    return row ? toDomainMembership(row) : null;
  }

  async findDefaultByUser(
    userId: string,
    tx?: PersistenceTransaction,
  ): Promise<Membership | null> {
    const row = await models.Membership.findOne({
      where: { userId, status: "active" },
      order: ORDER_BY_JOINED,
      transaction: tx as Transaction | undefined,
    });
    return row ? toDomainMembership(row) : null;
  }

  async findActivePageByUser(
    userId: string,
    page: MembershipPageRequest,
  ): Promise<MembershipPage> {
    return findPage({ userId, status: "active" }, page);
  }

  async findPageByOrganization(
    organizationId: string,
    page: MembershipPageRequest,
  ): Promise<MembershipPage> {
    return findPage({ organizationId }, page);
  }

  async findActiveByUsers(
    userIds: string[],
    organizationId: string,
  ): Promise<Membership[]> {
    if (userIds.length === 0) return [];
    const rows = await models.Membership.findAll({
      where: {
        userId: { [Op.in]: userIds },
        organizationId,
        status: "active",
      },
    });
    return rows.map(toDomainMembership);
  }

  async create(
    data: CreateMembershipDTO,
    tx?: PersistenceTransaction,
  ): Promise<Membership> {
    const transaction = tx as Transaction | undefined;
    const created = await models.Membership.create(
      {
        userId: data.userId,
        organizationId: data.organizationId,
        role: data.role,
        status: data.status ?? "active",
        joinedAt: new Date(),
      },
      { transaction },
    );
    await created.reload({ transaction });
    return toDomainMembership(created);
  }

  async save(
    membership: Membership,
    tx?: PersistenceTransaction,
  ): Promise<Membership> {
    const transaction = tx as Transaction | undefined;
    const row = await models.Membership.findByPk(membership.id, {
      transaction,
    });
    if (!row) throw new NotFoundError("Membership not found");
    await row.update({ role: membership.role }, { transaction });
    await reloadRow(row, "Membership not found", transaction);
    return toDomainMembership(row);
  }

  async countOwnersForUpdate(
    organizationId: string,
    tx: PersistenceTransaction,
  ): Promise<number> {
    // A row whose role changed while this waited is checked again, and left out.
    const owners = await models.Membership.findAll({
      attributes: ["id"],
      where: { organizationId, role: "owner", status: "active" },
      // One order for every caller, so two of them cannot deadlock.
      order: [["id", "ASC"]],
      lock: Transaction.LOCK.UPDATE,
      transaction: tx as Transaction,
    });
    return owners.length;
  }

  async delete(id: string, tx?: PersistenceTransaction): Promise<void> {
    const transaction = tx as Transaction | undefined;
    const row = await models.Membership.findByPk(id, { transaction });
    if (!row) throw new NotFoundError("Membership not found");
    await row.destroy({ transaction });
  }
}
