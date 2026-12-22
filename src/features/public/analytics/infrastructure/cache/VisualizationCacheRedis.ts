import { readCache, writeCache } from "@/shared/cache/redis-cache.js";
import { env } from "@/config/envManager.js";
import { readCachedJson } from "@/shared/cache/read.js";
import crypto from "node:crypto";
import {
  VisualizationCachePort,
  SingleVizCacheKey,
  DashboardVizCacheKey,
} from "../../application/ports/VisualizationCachePort.js";
import type { VizResponse } from "../../domain/types.js";
import type { DashboardVizResponse } from "../../application/ports/VisualizationReadRepository.js";

const TTL = env.VIZ_DEFAULT_TTL_SEC;

/** Through `redis-cache.ts`: a miss, or nothing stored, on any failure (ADR-0123). */
export class VisualizationCacheRedis implements VisualizationCachePort {
  async getSingleVisualization(
    params: SingleVizCacheKey,
  ): Promise<VizResponse | null> {
    const key = vizKey(params);
    const json = await readCache(key);
    if (!json) return null;
    const cached = readCachedJson(json, key);
    return cached.ok ? (cached.value as VizResponse) : null;
  }

  async setSingleVisualization(
    params: SingleVizCacheKey,
    value: VizResponse,
  ): Promise<void> {
    await writeCache(vizKey(params), JSON.stringify(value), TTL);
  }

  async getDashboardVisualization(
    params: DashboardVizCacheKey,
  ): Promise<DashboardVizResponse | null> {
    const key = vizDashKey(params);
    const json = await readCache(key);
    if (!json) return null;
    const cached = readCachedJson(json, key);
    return cached.ok ? (cached.value as DashboardVizResponse) : null;
  }

  async setDashboardVisualization(
    params: DashboardVizCacheKey,
    value: DashboardVizResponse,
  ): Promise<void> {
    await writeCache(vizDashKey(params), JSON.stringify(value), TTL);
  }
}

// organizationId is a mandatory segment in both the visible prefix and the hashed
// raw string — see ADR-0035. Cache keys are a tenant boundary that must be enforced
// independently of the repository layer's WHERE clauses.
function vizKey(input: SingleVizCacheKey) {
  const raw = `${input.organizationId}|${input.userId}|${input.metricId}|${input.bucketIso}|${input.startISO}|${input.endISO}|${input.tz}|${input.fill}`;
  const hash = crypto
    .createHash("sha1")
    .update(raw)
    .digest("base64url")
    .slice(0, 16);
  return `viz:${input.organizationId}:${input.userId}:${input.metricId}:${input.bucketIso}:${hash}`;
}

// Bumped when a dashboard response's values change meaning, so an entry written before is
// never read. 2: a bucket averaging 0 is 0, not null (query-values-mean-what-they-say D-01).
const DASHBOARD_RESPONSE_VERSION = 2;

function vizDashKey(input: DashboardVizCacheKey) {
  const raw = `v${DASHBOARD_RESPONSE_VERSION}|${input.organizationId}|${input.userId}|${input.metricIds.join(",")}|${input.bucketIso}|${input.startISO}|${input.endISO}|${input.tz}|${input.fill}|${input.versionCursor ?? ""}`;
  const hash = crypto
    .createHash("sha1")
    .update(raw)
    .digest("base64url")
    .slice(0, 16);
  return `vizdash:${input.organizationId}:${input.userId}:${input.bucketIso}:${hash}`;
}
