/**
 * Metric-category's cross-feature surface.
 *
 * Other features import this, never `index.ts` or `feature.ts` — those are the
 * composition root, for `src/app.ts` and `src/composition/`, and ESLint
 * rejects a sibling importing them. It is deliberately narrow: only what a
 * sibling genuinely needs. (It once also dodged an import cycle; importing any
 * feature module now constructs nothing.) See ADR-0045.
 */
export { toResponseDTO as toMetricCategoryResponseDTO } from "./infrastructure/http/dto.js";
export { toDomain as toMetricCategoryDomain } from "./infrastructure/mappers/MetricCategoryMapper.js";
// A metric's detail carries its category, count included (#491).
export { metricCountOf as categoryMetricCountOf } from "./infrastructure/persistence/metric-count.js";
// Metric clears the categories that count a metric with it (#437).
export { MetricCategoryCacheRedis } from "./infrastructure/cache/MetricCategoryCacheRedis.js";
export type { MetricCategoryRow } from "./infrastructure/mappers/MetricCategoryMapper.js";
export type { MetricCategoryResponseDTO } from "./infrastructure/http/dto.js";
