import type { VisualizationInvalidationPort } from "@/shared/application/ports/VisualizationInvalidationPort.js";

/**
 * What the other features cache about a metric (#437 J42, J43): a category counts its metrics,
 * and a metric's settings, logs and charts are gone or changed with it. Each part is satisfied
 * by the adapter of the feature that owns the keys, handed in by `src/composition/` (ADR-0023).
 *
 * None rejects: each is awaited after the metric's write has committed (ADR-0123).
 */
export type RelatedCaches = {
  categories: {
    /** The user's category lists, and the entries of these categories. */
    invalidateCategories(
      userId: string,
      organizationId: string,
      categoryIds: string[],
    ): Promise<void>;
  };
  settings: {
    invalidateSettingsLists(
      userId: string,
      organizationId: string,
    ): Promise<void>;
    /** The lists and every entry: an entry's key names the settings, not their metric. */
    invalidateAllSettings(
      userId: string,
      organizationId: string,
    ): Promise<void>;
  };
  logs: {
    /** The log lists, this metric's logs, and the stats that count them. */
    invalidateLogsOfMetric(
      userId: string,
      organizationId: string,
      metricId: string,
    ): Promise<void>;
  };
  charts: VisualizationInvalidationPort;
};
