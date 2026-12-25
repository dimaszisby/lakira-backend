/**
 * Metric-settings' cross-feature surface.
 *
 * Other features import this, never `index.ts` or `feature.ts` — those are the
 * composition root, for `src/app.ts` and `src/composition/`, and ESLint
 * rejects a sibling importing them. It is deliberately narrow: only what a
 * sibling genuinely needs. (It once also dodged an import cycle; importing any
 * feature module now constructs nothing.) See ADR-0045.
 */
export { toDomainMetricSettings } from "./infrastructure/persistence/mappers/MetricSettingsMapper.js";
// Metric clears a metric's settings with it (#437).
export { MetricSettingsCacheRedis } from "./infrastructure/cache/MetricSettingsCacheRedis.js";
export { toMetricSettingsResponseDTO } from "./infrastructure/http/presenter.js";
export type { MetricSettingsResponseDTO } from "./infrastructure/http/dto.js";
// The row a new metric gets, for src/composition/ to hand the metric feature (ADR-0115).
export { DefaultMetricSettingsSequelize } from "./infrastructure/providers/DefaultMetricSettingsSequelize.js";
