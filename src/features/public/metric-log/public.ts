/**
 * Metric-log's cross-feature surface.
 *
 * Other features import this, never `index.ts` or `feature.ts` — those are the
 * composition root, for `src/app.ts` and `src/composition/`, and ESLint
 * rejects a sibling importing them. It is deliberately narrow: only what a
 * sibling genuinely needs. (It once also dodged an import cycle; importing any
 * feature module now constructs nothing.) See ADR-0045.
 */
// Metric clears a deleted metric's logs with it (#437).
export { DeletedMetricLogCacheRedis } from "./infrastructure/cache/DeletedMetricLogCacheRedis.js";
export { toMetricLogResponseDTO } from "./infrastructure/http/dto.js";
export { toDomainMetricLog } from "./infrastructure/persistence/mappers/MetricLogReadMapper.js";
export type { MetricLogResponseDTO } from "./infrastructure/http/dto.js";
