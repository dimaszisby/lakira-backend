import { Metric } from "../models/metric.sequelize.js";
import { MetricCategory } from "@/features/metric-category/infrastructure/persistence/models/metric-category.sequelize.js";
import {
  toMetricCategoryDomain,
  type MetricCategoryRow,
} from "@/features/metric-category/public.js";
import { MetricSettings } from "@/features/metric-settings/infrastructure/persistence/models/metric-settings.sequelize.js";
import { MetricLog } from "@/features/metric-log/infrastructure/persistence/models/metric-log.sequelize.js";
import {
  MetricDomain,
  MetricDomainExtended,
  MetricLibraryDomain,
  MetricLibraryCategoryInfoDomain,
} from "../../../domain/metric.domain.js";
import logger from "@/utils/logger.js";
import { toDomainMetricSettings } from "@/features/metric-settings/public.js";
import { toDomainMetricLog } from "@/features/metric-log/public.js";

const toCategoryRow = (
  category: Partial<MetricCategoryRow>,
): MetricCategoryRow => ({
  id: category.id ?? "",
  userId: category.userId ?? "",
  name: category.name ?? "",
  color: category.color ?? "#E897A3",
  icon: category.icon ?? "📁",
  createdAt: category.createdAt ? new Date(category.createdAt) : new Date(0),
  updatedAt: category.updatedAt
    ? new Date(category.updatedAt)
    : category.createdAt
      ? new Date(category.createdAt)
      : new Date(0),
  metricCount: Number(computedOf(category, "metricCount") ?? 0),
});

const validateUserId = (userId: string | null | undefined) => {
  if (!userId) {
    logger.error("Metric object missing userId");
    throw new Error(
      "Metric is missing the required userId. This indicates a data integrity issue.",
    );
  }
  return userId;
};

export const toDomainMetric = (metric: Metric): MetricDomain => {
  validateUserId(metric.userId);

  return {
    id: metric.id,
    userId: metric.userId,
    categoryId: metric.categoryId,
    originalMetricId: metric.originalMetricId,
    name: metric.name,
    description: metric.description,
    defaultUnit: metric.defaultUnit,
    isPublic: metric.isPublic,
    deletedAt: metric.deletedAt ?? null,
    createdAt: metric.createdAt!,
    updatedAt: metric.updatedAt!,
  };
};

/**
 * A column the query computes. A Sequelize row holds one only in its
 * dataValues, readable through `get`; as a property it is undefined, so every
 * metric listed with a `logCount` of 0 (#251), and would show its category with
 * a `metricCount` of 0 (#491). A plain object carries it as a property.
 */
const computedOf = (row: object, column: string): unknown =>
  typeof (row as { get?: unknown }).get === "function"
    ? (row as { get: (key: string) => unknown }).get(column)
    : (row as Record<string, unknown>)[column];

export const logCountOf = (row: object): number =>
  Number((computedOf(row, "logCount") as number | string | undefined) ?? 0);

/** The name as Postgres lowers it, which is what the list sorts by (#437 J46). */
export const nameLowerOf = (row: object): string | undefined =>
  computedOf(row, "nameLower") as string | undefined;

export const toDomainMetricLibrary = (
  metric: MetricWithAssociations & { logCount?: number | string },
): MetricLibraryDomain => {
  validateUserId(metric.userId);

  const rawCategory = metric.MetricCategory ?? metric.category ?? null;
  const categoryDomain = rawCategory ? toDomainCategoryInfo(rawCategory) : null;
  const logCount = logCountOf(metric);

  return {
    id: metric.id,
    name: metric.name,
    description: metric.description,
    defaultUnit: metric.defaultUnit,
    isPublic: metric.isPublic,
    category: categoryDomain,
    // `settings` is the association's alias, the only key the list query fills; reading the
    // model's name instead is what hid #314. "Not Set" when there are none.
    goalType: metric.settings?.goalType ?? "Not Set",
    createdAt: metric.createdAt!,
    updatedAt: metric.updatedAt!,
    logCount,
  };
};

const toDomainCategoryInfo = (
  category: MetricCategory | MetricCategoryRow,
): MetricLibraryCategoryInfoDomain => {
  return {
    id: category.id,
    name: category.name,
    icon: category.icon,
    color: category.color,
  };
};

type MetricWithAssociations = Metric & {
  MetricCategory?: MetricCategory | MetricCategoryRow | null;
  category?: MetricCategory | MetricCategoryRow | null;
  MetricSettings?: MetricSettings | null;
  settings?: MetricSettings | null;
  MetricLogs?: MetricLog[] | null;
  logs?: MetricLog[] | null;
  logCount?: number | string;
};

export const toExtendedMetricDomain = (
  metric: MetricWithAssociations,
): MetricDomainExtended => {
  const domain = toDomainMetric(metric);

  const rawCategory = metric.MetricCategory ?? metric.category ?? null;
  const categoryDomain = rawCategory
    ? toMetricCategoryDomain(toCategoryRow(rawCategory))
    : null;

  const rawSettings = metric.MetricSettings ?? metric.settings ?? null;
  const settingsDomain = rawSettings
    ? toDomainMetricSettings(rawSettings)
    : null;

  const rawLogs = metric.MetricLogs ?? metric.logs ?? null;
  const logsDomain = rawLogs ? rawLogs.map(toDomainMetricLog) : null;

  return {
    ...domain,
    category: categoryDomain,
    settings: settingsDomain,
    logs: logsDomain,
  };
};
