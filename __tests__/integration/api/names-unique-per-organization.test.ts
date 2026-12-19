import { QueryTypes } from "sequelize";
import {
  api,
  authHeader,
  buildCategoryPayload,
  buildMetricPayload,
  createTestUser,
  uniqueName,
} from "../helpers/test-utils.js";
import { models, sequelize } from "@/infrastructure/db/models.js";

// #369 (Z40), ADR-0106: a metric's or a category's name is unique per user
// within an organization, the scope every use case checks.

const decodeOrgId = (token: string): string =>
  JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
    .organizationId;

/** Adds the user to a new organization and returns a token for it. */
/** A registered user's access token and refresh cookie: a switch needs both (ADR-0120). */
type Session = { user: { id: string }; token: string; cookie: string };

const tokenInSecondOrg = async (session: Session) => {
  const org = await models.Organization.create({
    name: "Second",
    slug: uniqueName("second").toLowerCase(),
  });
  return tokenFor(session, org.id);
};

/** Makes the user an active member of the organization and switches to it. */
const tokenFor = async (
  { user, token, cookie }: Session,
  organizationId: string,
) => {
  await models.Membership.create({
    userId: user.id,
    organizationId,
    role: "member",
    status: "active",
    joinedAt: new Date(),
  });
  const res = await api
    .post("/api/v1/auth/switch-org")
    .set("Authorization", authHeader(token))
    .set("Cookie", cookie)
    .send({ organizationId });
  expect(res.status).toBe(200);
  return res.body.data.token as string;
};

const RESOURCES = [
  {
    kind: "metric",
    path: "/api/v1/metrics",
    payload: (name: string) => buildMetricPayload({ name }),
    duplicate: "Metric already exists",
  },
  {
    kind: "category",
    path: "/api/v1/metric-categories",
    payload: (name: string) => buildCategoryPayload({ name }),
    duplicate: "Category already exists",
  },
] as const;

const create = (token: string, path: string, body: object) =>
  api.post(path).set("Authorization", authHeader(token)).send(body);

describe("Names are unique per user within an organization (ADR-0106)", () => {
  describe.each(RESOURCES)("$kind", ({ path, payload, duplicate }) => {
    it("lets a member of two organizations use one name in each", async () => {
      const created = await createTestUser();
      const { token } = created;
      const secondToken = await tokenInSecondOrg(created);
      const name = uniqueName("Shared name");

      const first = await create(token, path, payload(name));
      const second = await create(secondToken, path, payload(name));

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
    });

    it("lets two members of one organization each use one name", async () => {
      const owner = await createTestUser();
      const member = await createTestUser();
      const memberToken = await tokenFor(member, decodeOrgId(owner.token));
      const name = uniqueName("Steps");

      const first = await create(owner.token, path, payload(name));
      const second = await create(memberToken, path, payload(name));

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
    });

    it("refuses one user the same name in another case in one organization", async () => {
      const { token } = await createTestUser();
      const name = uniqueName("Planning");

      const first = await create(token, path, payload(name));
      const second = await create(token, path, payload(name.toUpperCase()));

      expect(first.status).toBe(201);
      expect(second.status).toBe(409);
      expect(second.body.message).toBe(duplicate);
    });
  });

  it("refuses a category's name again by the check, where JavaScript and Postgres lower-case it differently", async () => {
    // toLowerCase() gives the closing Σ as ς; Postgres's lower() gives σ, or
    // keeps Σ under the C locale. A check that lower-cased in JavaScript missed
    // the stored row, and the index answered "Duplicate value".
    const { token } = await createTestUser();
    const name = `${uniqueName("Route")} ΟΔΟΣ`;

    const first = await create(
      token,
      "/api/v1/metric-categories",
      buildCategoryPayload({ name }),
    );
    const second = await create(
      token,
      "/api/v1/metric-categories",
      buildCategoryPayload({ name }),
    );

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.body.message).toBe("Category already exists");
  });

  it("renames a category in case only", async () => {
    const { token } = await createTestUser();
    const name = uniqueName("Planning");
    const created = await create(
      token,
      "/api/v1/metric-categories",
      buildCategoryPayload({ name }),
    );
    expect(created.status).toBe(201);

    const res = await api
      .put(`/api/v1/metric-categories/${created.body.data.id}`)
      .set("Authorization", authHeader(token))
      .send({ name: name.toLowerCase() });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe(name.toLowerCase());
  });

  it("keys both unique indexes on organization, user and the lower-cased name", async () => {
    const rows = await sequelize.query<{
      tablename: string;
      indexname: string;
      indexdef: string;
    }>(
      `SELECT tablename, indexname, indexdef FROM pg_indexes
       WHERE tablename IN ('metrics', 'metric_categories')
         AND indexname LIKE 'uq\\_%'
       ORDER BY tablename, indexname`,
      { type: QueryTypes.SELECT },
    );

    expect(rows.map((row) => row.indexname)).toEqual([
      "uq_metric_categories_org_user_name",
      "uq_metrics_org_user_name",
    ]);
    for (const row of rows) {
      expect(row.indexdef).toContain("UNIQUE INDEX");
      expect(row.indexdef).toContain(
        "(organization_id, user_id, lower((name)::text))",
      );
      expect(row.indexdef).toContain("WHERE (deleted_at IS NULL)");
    }
  });
});
