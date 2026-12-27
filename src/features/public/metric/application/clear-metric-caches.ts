import type { CachePort } from "./ports/CachePort.js";
import type { RelatedCaches } from "./ports/RelatedCachesPort.js";

type Owner = { userId: string; organizationId: string };
/** The fields of a metric that another feature's cached answer shows. */
type Shown = { id: string; categoryId: string | null; defaultUnit: string };

const only = (...ids: (string | null | undefined)[]): string[] =>
  ids.filter((id) => id != null);

/**
 * Everything cached that shows a metric, once a write to it has committed (#437 J42, J43): one
 * method per kind of write, so the list of what each changes is kept here and nowhere else. A
 * new cached answer that shows a metric is added to the writes that change it.
 *
 * The clears of one write start together, so a Redis that hangs costs one deadline and not one
 * for each (ADR-0123).
 */
export class ClearMetricCaches {
  constructor(
    private cache: CachePort,
    private related: RelatedCaches,
  ) {}

  /** A new metric has a settings row of its own, and its category counts it. */
  async created(
    owner: Owner,
    metrics: Pick<Shown, "categoryId">[],
  ): Promise<void> {
    if (!this.cache.isEnabled()) return;
    const { userId, organizationId } = owner;
    const recounted = only(...metrics.map(({ categoryId }) => categoryId));
    await Promise.all([
      this.metrics(owner, recounted),
      this.related.settings.invalidateSettingsLists(userId, organizationId),
      this.categories(owner, recounted),
    ]);
  }

  /** A move changes the count of the category it left and of the one it went to. */
  async updated(owner: Owner, before: Shown, after: Shown): Promise<void> {
    if (!this.cache.isEnabled()) return;
    const { userId, organizationId } = owner;
    const moved = before.categoryId !== after.categoryId;
    const recounted = moved ? only(before.categoryId, after.categoryId) : [];
    await Promise.all([
      this.metrics(owner, recounted, after.id),
      this.categories(owner, recounted),
      // A chart carries the unit. The dashboard's key follows the metric by itself.
      ...(before.defaultUnit !== after.defaultUnit
        ? [
            this.related.charts.invalidateByMetric(
              userId,
              organizationId,
              after.id,
            ),
          ]
        : []),
    ]);
  }

  /**
   * Its settings and logs are not found from here on. No clear for its charts: a chart is
   * answered only once the metric is found, and the dashboard's key names its metrics.
   */
  async deleted(owner: Owner, metric: Shown): Promise<void> {
    if (!this.cache.isEnabled()) return;
    const { userId, organizationId } = owner;
    const recounted = only(metric.categoryId);
    await Promise.all([
      this.metrics(owner, recounted, metric.id),
      this.categories(owner, recounted),
      this.related.settings.invalidateAllSettings(userId, organizationId),
      this.related.logs.invalidateLogsOfMetric(
        userId,
        organizationId,
        metric.id,
      ),
    ]);
  }

  /**
   * The metric lists, and the written metric's detail; or every detail when the write changed how
   * many metrics a category holds, since each carries its category with that count (#491).
   */
  private metrics(
    { userId, organizationId }: Owner,
    recounted: string[],
    metricId?: string,
  ): Promise<void> {
    return recounted.length
      ? this.cache.invalidateAllMetrics(userId, organizationId)
      : this.cache.invalidateMetrics(userId, organizationId, metricId);
  }

  private async categories(
    { userId, organizationId }: Owner,
    ids: string[],
  ): Promise<void> {
    if (!ids.length) return;
    await this.related.categories.invalidateCategories(userId, organizationId, [
      ...new Set(ids),
    ]);
  }
}
