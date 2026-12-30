import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
// example-domain:start
import {
  CategoryMetricsSequelize,
  MetricAccessSequelize,
  MetricCacheRedis,
} from "@/features/metric/public.js";
import {
  buildAnalyticsFeature,
  type AnalyticsFeature,
} from "@/features/analytics/feature.js";
// example-domain:end
import type { AuthFeature } from "@/features/auth/feature.js";
// example-domain:start
import {
  buildMetricFeature,
  type MetricFeature,
} from "@/features/metric/feature.js";
import {
  buildMetricCategoryFeature,
  type MetricCategoryFeature,
} from "@/features/metric-category/feature.js";
import { AnalyticsVisualizationInvalidationAdapter } from "@/features/analytics/public.js";
import { MetricCategoryCacheRedis } from "@/features/metric-category/public.js";
import type { MetricLogFeature } from "@/features/metric-log/feature.js";
import { DeletedMetricLogCacheRedis } from "@/features/metric-log/public.js";
import {
  buildMetricSettingsFeature,
  type MetricSettingsFeature,
} from "@/features/metric-settings/feature.js";
import {
  DefaultMetricSettingsSequelize,
  MetricSettingsCacheRedis,
} from "@/features/metric-settings/public.js";
// example-domain:end
import { buildWiredAuthFeature } from "./auth.js";
// example-domain:start
import { buildWiredMetricLogFeature } from "./metric-log.js";
// example-domain:end

/** Every feature the HTTP app serves, each built once and handed to its router (ADR-0072). */
export type AppFeatures = {
  auth: AuthFeature;
  // example-domain:start
  analytics: AnalyticsFeature;
  metric: MetricFeature;
  metricCategory: MetricCategoryFeature;
  metricLog: MetricLogFeature;
  metricSettings: MetricSettingsFeature;
  // example-domain:end
};

/**
 * The features as the HTTP server runs them (ADR-0056, ADR-0072).
 *
 * The one place the app's features are built. A feature with a composition root of
 * its own, as auth has, is built through it, so the server and the worker wire it the
 * same way. One auth instance serves the auth, organization, invite and membership
 * routers. A feature's factory takes another feature's adapter, never imports it
 * (metric-access-wiring D-01). Import a feature here through its `feature.ts` or
 * `public.ts` only.
 *
 * `messageQueue` is what legitimately differs per process: the server passes its
 * publisher, a test passes nothing and gets the no-op queue.
 */
export const buildWiredFeatures = ({
  messageQueue,
}: { messageQueue?: MessageQueuePort } = {}): AppFeatures => {
  // example-domain:start
  // One access adapter serves analytics, metric-log and metric-settings.
  const metricAccess = new MetricAccessSequelize();
  const metricCache = new MetricCacheRedis();
  // example-domain:end
  return {
    auth: buildWiredAuthFeature({ messageQueue }),
    // example-domain:start
    analytics: buildAnalyticsFeature({ metricAccess }),
    // A new metric's settings row is written by metric-settings (ADR-0115).
    metric: buildMetricFeature({
      settings: new DefaultMetricSettingsSequelize(),
      // A metric write clears what shows the metric elsewhere (#437).
      relatedCaches: {
        categories: new MetricCategoryCacheRedis(),
        settings: new MetricSettingsCacheRedis(),
        logs: new DeletedMetricLogCacheRedis(),
        charts: new AnalyticsVisualizationInvalidationAdapter(),
      },
    }),
    // A category write clears the metric caches: a metric shows its category (#424). Its delete
    // leaves its metrics without one (ADR-0158).
    metricCategory: buildMetricCategoryFeature({
      metricCache,
      categoryMetrics: new CategoryMetricsSequelize(),
    }),
    metricLog: buildWiredMetricLogFeature({ messageQueue, metricAccess }),
    // A settings write clears the metric caches too: the list carries the goal type (#314).
    metricSettings: buildMetricSettingsFeature({
      metricAccess,
      metricCache,
    }),
    // example-domain:end
  };
};
