import {
  Op,
  OrderItem,
  Sequelize,
  WhereOptions,
  FindAttributeOptions,
  ProjectionAlias,
  Transaction,
} from "sequelize";
import { models } from "@/infrastructure/db/models.js";
import { containsText } from "@/shared/infrastructure/persistence/contains-text.js";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";
import {
  METRIC_CATEGORY_COLOR_RULE,
  METRIC_CATEGORY_ICON_RULE,
} from "@/shared/constants/metric-constraints.js";
import type { PersistenceTransaction } from "@/shared/domain/PersistenceTransaction.js";
import { MetricCategoryRepository } from "../../../domain/repositories/MetricCategoryRepository.js";
import {
  ListQuery,
  ListResult,
  SortParam,
  SortField,
} from "../../../domain/types.js";
import { MetricCategory } from "../../../domain/entities/MetricCategory.js";
import {
  MetricCategoryRow,
  toDomain,
} from "../../mappers/MetricCategoryMapper.js";
import { metricCategoryCursor } from "../../metric-category-cursor.js";
import { metricCountOf } from "../metric-count.js";

type MetricCategoryListCursor = NonNullable<
  ReturnType<typeof metricCategoryCursor.decode>
>;

const metricCount = (): ProjectionAlias => [
  metricCountOf("MetricCategory"),
  "metricCount",
];

/** What the name sort orders by and pages by: Postgres's `lower()`, on both sides (#437 J46). */
const nameLowerSql = () => Sequelize.fn("lower", Sequelize.col("name"));

const baseAttrs = (): FindAttributeOptions => ({ include: [metricCount()] });

const listAttrs = (): FindAttributeOptions => ({
  include: [metricCount(), [nameLowerSql(), "nameLower"]],
});

export class MetricCategoryRepositorySequelize implements MetricCategoryRepository {
  async findById(userId: string, organizationId: string, id: string) {
    const row = (await models.MetricCategory.findOne({
      where: { id, userId, organizationId, deletedAt: null },
      attributes: baseAttrs(), // includes metricCount
      raw: true,
      nest: true,
    })) as MetricCategoryRow | null;

    return row ? toDomain(row) : null;
  }

  /**
   * Case-insensitive, as `uq_metric_categories_org_user_name` is (ADR-0106).
   * Both sides go through Postgres's `lower()`, the function the index uses:
   * JavaScript's `toLowerCase()` differs from it on some letters (a final
   * sigma, a dotted I), and the check would then disagree with the index.
   */
  async existsByName(
    userId: string,
    organizationId: string,
    name: string,
    exceptId?: string,
  ) {
    const count = await models.MetricCategory.count({
      where: {
        userId,
        organizationId,
        ...(exceptId && { id: { [Op.ne]: exceptId } }),
        [Op.and]: Sequelize.where(
          Sequelize.fn("lower", Sequelize.col("name")),
          Sequelize.fn("lower", name),
        ),
      },
    });
    return count > 0;
  }

  async create(
    userId: string,
    organizationId: string,
    data: { name: string; color?: string; icon?: string },
    tx?: PersistenceTransaction,
  ) {
    const transaction = tx as Transaction | undefined;
    const created = await models.MetricCategory.create(
      {
        userId,
        organizationId,
        name: data.name,
        color: data.color ?? METRIC_CATEGORY_COLOR_RULE.default,
        icon: data.icon ?? METRIC_CATEGORY_ICON_RULE.default,
      },
      { transaction },
    );

    // reload as raw row with metricCount
    const fresh = (await models.MetricCategory.findByPk(created.id, {
      attributes: baseAttrs(),
      raw: true,
      nest: true,
      transaction,
    })) as MetricCategoryRow;

    // metricCount isn't on a new row; default to 0
    return toDomain({ ...fresh, metricCount: 0 });
  }

  async update(
    userId: string,
    organizationId: string,
    id: string,
    patch: Partial<{ name: string; color: string; icon: string }>,
  ) {
    const row = await models.MetricCategory.findOne({
      where: { id, userId, organizationId, deletedAt: null },
    });
    if (!row) throw new NotFoundError("Metric Category not found");
    await row.update(patch);

    const fresh = (await models.MetricCategory.findByPk(id, {
      attributes: baseAttrs(),
      raw: true,
      nest: true,
    })) as MetricCategoryRow | null;
    // Deleted by another request since the write (#424 K44).
    if (!fresh) throw new NotFoundError("Metric Category not found");

    return toDomain(fresh);
  }

  async delete(
    userId: string,
    organizationId: string,
    id: string,
    tx: PersistenceTransaction,
  ) {
    await models.MetricCategory.destroy({
      where: { id, userId, organizationId },
      transaction: tx as Transaction,
    });
  }

  async list(q: ListQuery): Promise<ListResult<MetricCategory>> {
    const { field, dir } = normalizeSort(q.sort);
    const where = buildWhere(q.userId, q.organizationId, q.q, q.filter);
    const pageSize = Math.min(Math.max(q.limit || 20, 1), 100);

    const totalCount = q.includeTotal
      ? await models.MetricCategory.count({ where })
      : undefined;

    // cursor window
    let windowWhere: WhereOptions = where;
    if (q.after) {
      const c = metricCategoryCursor.decode(q.after);
      if (c && c.sort === q.sort)
        windowWhere = {
          [Op.and]: [where, buildCursorPredicate(c, field, dir)],
        };
    }

    const rows = (await models.MetricCategory.findAll({
      where: windowWhere,
      limit: pageSize + 1,
      order: buildOrder(field, dir),
      attributes: listAttrs(),
      raw: true,
      nest: true,
    })) as unknown as (MetricCategoryRow & { nameLower: string })[];

    const hasMore = rows.length > pageSize;
    const page = hasMore ? rows.slice(0, pageSize) : rows;
    const items = page.map(toDomain);

    let nextCursor: string | undefined;
    if (hasMore && items.length) {
      const last = items[items.length - 1];
      const payload: MetricCategoryListCursor = { sort: q.sort, id: last.id };
      if (field === "createdAt")
        payload.createdAt = last.createdAt.toISOString();
      else if (field === "updatedAt")
        payload.updatedAt = last.updatedAt.toISOString();
      else if (field === "name")
        payload.nameLower = page[page.length - 1]!.nameLower;
      else payload.metricCount = last.metricCount;
      nextCursor = metricCategoryCursor.encode(payload);
    }

    return {
      items,
      nextCursor,
      sort: q.sort,
      limit: pageSize,
      ...(q.q && { q: q.q }),
      ...(q.filter && { filter: q.filter }),
      ...(q.includeTotal && { totalCount }),
    };
  }
}

/*** helpers copied from your current code and kept private here ***/
type Dir = "ASC" | "DESC";

function normalizeSort(sort: SortParam): { field: SortField; dir: Dir } {
  const dir: Dir = sort.startsWith("-") ? "DESC" : "ASC";
  const field = (sort.startsWith("-") ? sort.slice(1) : sort) as SortField;
  return ["createdAt", "updatedAt", "name", "metricCount"].includes(field)
    ? { field, dir }
    : { field: "createdAt", dir: "DESC" };
}
function buildWhere(
  userId: string,
  organizationId: string,
  q?: string,
  filter?: { name?: string },
): WhereOptions {
  const and: Array<Record<string, unknown>> = [
    { userId },
    { organizationId },
    { deletedAt: null },
  ];
  if (q) and.push({ name: containsText(q) });
  if (filter?.name) and.push({ name: containsText(filter.name) });
  return { [Op.and]: and };
}
function buildCursorPredicate(
  c: MetricCategoryListCursor,
  field: SortField,
  dir: Dir,
): WhereOptions {
  const ltgt = dir === "DESC" ? Op.lt : Op.gt,
    eq = Op.eq;
  switch (field) {
    case "createdAt": {
      const C = new Date(c.createdAt!);
      return {
        [Op.or]: [
          { createdAt: { [ltgt]: C } },
          { [Op.and]: [{ createdAt: { [eq]: C } }, { id: { [ltgt]: c.id } }] },
        ],
      };
    }
    case "updatedAt": {
      const U = new Date(c.updatedAt!);
      return {
        [Op.or]: [
          { updatedAt: { [ltgt]: U } },
          { [Op.and]: [{ updatedAt: { [eq]: U } }, { id: { [ltgt]: c.id } }] },
        ],
      };
    }
    case "name": {
      const nameExpr = nameLowerSql();
      const last = c.nameLower!;
      return {
        [Op.or]: [
          Sequelize.where(nameExpr, { [ltgt]: last }),
          {
            [Op.and]: [
              Sequelize.where(nameExpr, { [eq]: last }),
              { id: { [ltgt]: c.id } },
            ],
          },
        ],
      };
    }
    case "metricCount": {
      const last = c.metricCount!;
      const scalar = metricCountOf("MetricCategory");
      return {
        [Op.or]: [
          Sequelize.where(scalar, { [ltgt]: last }),
          {
            [Op.and]: [
              Sequelize.where(scalar, { [eq]: last }),
              { id: { [ltgt]: c.id } },
            ],
          },
        ],
      };
    }
  }
}
function buildOrder(field: SortField, dir: Dir): OrderItem[] {
  switch (field) {
    case "name":
      return [
        [nameLowerSql(), dir],
        ["id", dir],
      ];
    case "metricCount":
      return [
        [metricCountOf("MetricCategory"), dir],
        ["id", dir],
      ];
    case "updatedAt":
      return [
        ["updatedAt", dir],
        ["id", dir],
      ];
    default:
      return [
        ["createdAt", dir],
        ["id", dir],
      ];
  }
}
