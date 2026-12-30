// example-domain:start
import { appWith } from "../helpers/app-with.js";
// example-domain:end
import {
  api,
  authHeader,
  // example-domain:start
  createCategory,
  createMetric,
  createMetricLog,
  // example-domain:end
  createTestUser,
  sessionCookieOf,
} from "../helpers/test-utils.js";
// example-domain:start
import { buildMetricCategoryFeature } from "@/features/metric-category/feature.js";
import { categoryEntryKey } from "@/features/metric-category/application/cache.constants.js";
import type { CachePort } from "@/features/metric-category/application/ports/CachePort.js";
// example-domain:end

/**
 * #509 (ADR-0146). An id in capitals names the same row in Postgres, but it is another text:
 * it did not equal the stored id, and a write by it cleared a cache entry nobody reads.
 */
const claimsOf = (token: string) =>
  JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
    organizationId: string;
  };

describe("an id sent in capitals (#509)", () => {
  // example-domain:start
  it("finds a log by its own metric", async () => {
    const { token } = await createTestUser();
    const { metric } = await createMetric(token);
    const { log } = await createMetricLog(token, metric.id);

    const read = (id: string, metricId: string) =>
      api
        .get(`/api/v1/metric-logs/${id}`)
        .query({ metricId })
        .set("Authorization", authHeader(token));
    const usual = await read(log.id, metric.id);
    const capitals = await read(log.id.toUpperCase(), metric.id.toUpperCase());

    expect(usual.status).toBe(200);
    expect(capitals.status).toBe(200);
    expect(capitals.body).toEqual(usual.body);
  });
  // example-domain:end

  it("lists the members of the caller's own organization", async () => {
    const { token } = await createTestUser();
    const { organizationId } = claimsOf(token);

    const res = await api
      .get(`/api/v1/organizations/${organizationId.toUpperCase()}/members`)
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(200);
  });

  it("puts the stored id in the token of a switched session", async () => {
    const { token, payload } = await createTestUser();
    const { organizationId } = claimsOf(token);
    const login = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });

    const res = await api
      .post("/api/v1/auth/switch-org")
      .set("Authorization", authHeader(login.body.data.token))
      .set("Cookie", sessionCookieOf(login))
      .send({ organizationId: organizationId.toUpperCase() });

    expect(res.status).toBe(200);
    expect(claimsOf(res.body.data.token).organizationId).toBe(organizationId);
  });

  // example-domain:start
  it("clears the category's cache entry when a write names it in capitals", async () => {
    const deleted: string[] = [];
    const cache: CachePort = {
      isEnabled: () => true,
      get: async () => null,
      set: async () => undefined,
      delete: async (key) => {
        deleted.push(key);
      },
      delByPattern: async () => undefined,
    };
    const app = appWith({
      metricCategory: buildMetricCategoryFeature(
        {
          metricCache: { invalidateAllMetrics: async () => undefined },
          categoryMetrics: { leaveCategory: async () => undefined },
        },
        { cache },
      ),
    });
    const { token, user } = await createTestUser();
    const { category } = await createCategory(token);

    const res = await app
      .put(`/api/v1/metric-categories/${category.id.toUpperCase()}`)
      .set("Authorization", authHeader(token))
      .send({ name: "Renamed", color: "#D9D9D9", icon: "x" });

    expect(res.status).toBe(200);
    expect(deleted).toContain(
      categoryEntryKey(
        claimsOf(token).organizationId,
        user.id as string,
        category.id,
      ),
    );
  });
  // example-domain:end
});
