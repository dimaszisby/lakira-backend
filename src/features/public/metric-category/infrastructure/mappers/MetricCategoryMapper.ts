import { MetricCategory as MetricCategoryDomain } from "../../domain/entities/MetricCategory.js";

export type MetricCategoryRow = {
  id: string;
  userId: string;
  name: string;
  color: string;
  icon: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  metricCount?: number; // from SELECT literal
};

/**
 * * Mapper: Sequelize → Domain
 */
export const toDomain = (row: MetricCategoryRow): MetricCategoryDomain =>
  MetricCategoryDomain.fromPersistence({
    id: row.id,
    userId: row.userId,
    name: row.name,
    color: row.color,
    icon: row.icon,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt ?? null,
    metricCount: Number(row.metricCount ?? 0),
  });
