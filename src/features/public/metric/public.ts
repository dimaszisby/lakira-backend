/**
 * Metric's cross-feature surface.
 *
 * Other features import this, never `index.ts` or `feature.ts` — those are the
 * composition root, for `src/app.ts` and `src/composition/`, and ESLint
 * rejects a sibling importing them. It is deliberately narrow: only what a
 * sibling genuinely needs. (It once also dodged an import cycle; importing any
 * feature module now constructs nothing.) See ADR-0045.
 */
export { MetricAccessSequelize } from "./infrastructure/providers/MetricAccessSequelize.js";
// A category's delete leaves its metrics without one (ADR-0158).
export { CategoryMetricsSequelize } from "./infrastructure/providers/CategoryMetricsSequelize.js";
// Metric-log clears a metric's cached list and entry with it (#251).
export { MetricCacheRedis } from "./infrastructure/cache/MetricCacheRedis.js";
