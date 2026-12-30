import { jest } from "@jest/globals";
import {
  api,
  authHeader,
  buildCategoryPayload,
  createCategory,
  createMetric,
  createTestUser,
  uniqueName,
} from "../helpers/test-utils.js";
import { models } from "@/infrastructure/db/models.js";
import { MetricCategoryFactory } from "@/features/metric-category/domain/services/MetricCategoryFactory.js";

describe("Metric Category API", () => {
  let token: string;

  beforeEach(async () => {
    ({ token } = await createTestUser());
  });

  it("creates a metric category with defaults", async () => {
    const payload = buildCategoryPayload({ color: "#123456", icon: "💪" });
    const res = await api
      .post("/api/v1/metric-categories")
      .set("Authorization", authHeader(token))
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("success");
    expect(res.body.message).toBe("Category created successfully");
    expect(res.body.data).toMatchObject({
      name: payload.name,
      color: "#123456",
      icon: "💪",
    });
  });

  it("lists categories via cursor pagination", async () => {
    const strengthName = uniqueName("Strength");
    await Promise.all([
      createCategory(token, { name: strengthName }),
      createCategory(token, { name: uniqueName("Mobility") }),
    ]);

    const res = await api
      .get("/api/v1/metric-categories")
      .set("Authorization", authHeader(token))
      .query({ limit: 10, includeTotal: true, q: strengthName });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("success");
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].name).toBe(strengthName);
    expect(res.body.data).toHaveProperty("totalCount", 1);
  });

  // #550 L47: each of these is a wildcard, or the escape, in the pattern the search becomes.
  it.each(["%", "_", "\\"])(
    "finds a name by the character %j, and no name without it",
    async (character) => {
      const name = `Half ${character} done`;
      await createCategory(token, { name });
      await createCategory(token, { name: "Half and done" });

      for (const query of [{ q: character }, { "filter[name]": character }]) {
        const res = await api
          .get("/api/v1/metric-categories")
          .set("Authorization", authHeader(token))
          .query(query);

        expect(res.status).toBe(200);
        expect(
          res.body.data.items.map((item: { name: string }) => item.name),
        ).toEqual([name]);
      }
    },
  );

  it("retrieves a category by id", async () => {
    const { category } = await createCategory(token);
    const res = await api
      .get(`/api/v1/metric-categories/${category.id}`)
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(category.id);
  });

  it("updates a category", async () => {
    const { category } = await createCategory(token, { name: "Body" });
    const res = await api
      .put(`/api/v1/metric-categories/${category.id}`)
      .set("Authorization", authHeader(token))
      .send({ name: "Body Mass" });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Category updated successfully");
    expect(res.body.data.name).toBe("Body Mass");
  });

  it("deletes a category", async () => {
    const { category } = await createCategory(token);
    const res = await api
      .delete(`/api/v1/metric-categories/${category.id}`)
      .set("Authorization", authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Category deleted successfully");
  });

  // #550 L42, ADR-0158. The metric kept the id, and a form that sent it back got a 404.
  it("leaves the metrics of a deleted category without one", async () => {
    const as = (req: ReturnType<typeof api.get>) =>
      req.set("Authorization", authHeader(token));
    const { category } = await createCategory(token);
    const { category: other } = await createCategory(token);
    const { metric } = await createMetric(token, { categoryId: category.id });
    const { metric: elsewhere } = await createMetric(token, {
      categoryId: other.id,
    });

    await as(api.delete(`/api/v1/metric-categories/${category.id}`)).expect(
      200,
    );

    const read = await as(api.get(`/api/v1/metrics/${metric.id}`)).expect(200);
    expect(read.body.data.categoryId).toBeNull();
    // Emptied by the delete, not edited by the user: it stays where a list by date had it.
    expect(read.body.data.updatedAt).toBe(metric.updatedAt);
    await as(api.put(`/api/v1/metrics/${metric.id}`))
      .send({ name: "Renamed", categoryId: read.body.data.categoryId })
      .expect(200);

    const untouched = await as(
      api.get(`/api/v1/metrics/${elsewhere.id}`),
    ).expect(200);
    expect(untouched.body.data.categoryId).toBe(other.id);
  });

  it("prevents duplicate category names per user", async () => {
    const payload = buildCategoryPayload({ name: "Cardio" });
    await api
      .post("/api/v1/metric-categories")
      .set("Authorization", authHeader(token))
      .send(payload);

    const res = await api
      .post("/api/v1/metric-categories")
      .set("Authorization", authHeader(token))
      .send(payload);

    expect(res.status).toBe(409);
    expect(res.body.status).toBe("fail");
  });

  it("validates required fields", async () => {
    const res = await api
      .post("/api/v1/metric-categories")
      .set("Authorization", authHeader(token))
      .send({ name: "" });

    expect(res.status).toBe(400);
    expect(res.body.status).toBe("fail");
  });

  // #388 (Q40, dated run of 2026-12-04; ADR-0110): the request follows the
  // domain's name rule, so a name the column cannot hold answers 400, not 500.
  describe("the name rule", () => {
    const post = (body: Record<string, unknown>) =>
      api
        .post("/api/v1/metric-categories")
        .set("Authorization", authHeader(token))
        .send(buildCategoryPayload(body));
    const fields = (res: { body: { errors?: { field: string }[] } }) =>
      (res.body.errors ?? []).map((e) => e.field);

    it.each([
      ["300 characters", "a".repeat(300)],
      ["65 characters", "a".repeat(65)],
      ["only whitespace", "   "],
    ])("refuses a name of %s with 400 on create", async (_label, name) => {
      const res = await post({ name });

      expect(res.status).toBe(400);
      expect(fields(res)).toEqual(["body.name"]);
    });

    it("accepts a name of 64 characters, counting an emoji as one", async () => {
      const name = `${"a".repeat(63)}💪`;
      const res = await post({ name });

      expect(res.status).toBe(201);
      expect(res.body.data.name).toBe(name);
    });

    it("stores a trimmed name, so a padded one is the same name", async () => {
      const first = await post({ name: "  Health  " });
      expect(first.status).toBe(201);
      expect(first.body.data.name).toBe("Health");

      const second = await post({ name: "Health" });
      expect(second.status).toBe(409);
    });

    it.each([
      ["300 characters", "a".repeat(300)],
      ["only whitespace", "   "],
    ])("refuses a name of %s with 400 on update", async (_label, name) => {
      const { category } = await createCategory(token, { name: "Body" });
      const res = await api
        .put(`/api/v1/metric-categories/${category.id}`)
        .set("Authorization", authHeader(token))
        .send({ name });

      expect(res.status).toBe(400);
      expect(fields(res)).toEqual(["body.name"]);
    });

    it.each(["color", "icon"])(
      "refuses a %s longer than its column with 400",
      async (field) => {
        const res = await post({ name: "Long", [field]: "a".repeat(300) });

        expect(res.status).toBe(400);
        expect(fields(res)).toEqual([`body.${field}`]);
      },
    );

    // Review M1: Sequelize writes a NUL byte as the two characters "\\0", so
    // the row held something other than what was sent; it answered 201.
    it.each(["color", "icon"])(
      "refuses a %s holding a NUL byte with 400",
      async (field) => {
        const res = await post({ name: "Nul", [field]: "a\u0000b" });

        expect(res.status).toBe(400);
        expect(fields(res)).toEqual([`body.${field}`]);
      },
    );

    it("names the rule a refused name broke", async () => {
      const blank = await post({ name: "   " });
      const long = await post({ name: "a".repeat(65) });

      expect(blank.body.errors[0].message).toBe("Name is required");
      expect(long.body.errors[0].message).toBe("Name exceeds length limit");
    });

    it("stores a trimmed name on update", async () => {
      const { category } = await createCategory(token, { name: "Body" });
      const res = await api
        .put(`/api/v1/metric-categories/${category.id}`)
        .set("Authorization", authHeader(token))
        .send({ name: "  Body Mass  " });

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe("Body Mass");
    });
  });

  it("returns 404 for unknown categories", async () => {
    const unknownId = "11111111-1111-1111-1111-111111111111";
    const [getRes, putRes, deleteRes] = await Promise.all([
      api
        .get(`/api/v1/metric-categories/${unknownId}`)
        .set("Authorization", authHeader(token)),
      api
        .put(`/api/v1/metric-categories/${unknownId}`)
        .set("Authorization", authHeader(token))
        .send({ name: "Updated" }),
      api
        .delete(`/api/v1/metric-categories/${unknownId}`)
        .set("Authorization", authHeader(token)),
    ]);

    [getRes, putRes, deleteRes].forEach((response) => {
      expect(response.status).toBe(404);
      expect(response.body.status).toBe("fail");
    });
  });

  it("blocks unauthenticated access", async () => {
    const res = await api.post("/api/v1/metric-categories").send({
      name: "Cardio",
    });

    expect(res.status).toBe(401);
    expect(res.body.status).toBe("fail");
  });

  it("rejects invalid tokens", async () => {
    const res = await api
      .get("/api/v1/metric-categories")
      .set("Authorization", "Bearer invalid");

    expect(res.status).toBe(401);
    expect(res.body.status).toBe("fail");
  });

  it("respects optional fields during updates", async () => {
    const { category } = await createCategory(token);
    const res = await api
      .put(`/api/v1/metric-categories/${category.id}`)
      .set("Authorization", authHeader(token))
      .send({ icon: "🔥", color: "#00FF00" });

    expect(res.status).toBe(200);
    expect(res.body.data.icon).toBe("🔥");
    expect(res.body.data.color).toBe("#00FF00");
  });

  // #391 Q48: each category was committed on its own, so a name taken halfway answered 409
  // and kept the ones before it.
  describe("dummy categories", () => {
    const names = async () =>
      (await models.MetricCategory.findAll({ attributes: ["name"] })).map(
        (row) => row.name,
      );
    const generate = (count: number) =>
      api
        .post("/api/v1/metric-categories/dummy")
        .set("Authorization", authHeader(token))
        .send({ count });

    afterEach(() => jest.restoreAllMocks());

    it("creates the whole batch", async () => {
      const res = await generate(25);

      expect(res.status).toBe(201);
      expect(res.body.data).toHaveLength(25);
      expect(await names()).toHaveLength(25);
    });

    it("creates none of the batch when one name is taken", async () => {
      await createCategory(token, { name: "Taken" });
      const factory = new MetricCategoryFactory();
      const made = ["First", "Second", "taken", "Fourth"].map((name) =>
        factory.generate({ userId: "user-1", name }),
      );
      jest
        .spyOn(MetricCategoryFactory.prototype, "generate")
        .mockImplementation(() => made.shift()!);

      const res = await generate(4);

      expect(res.status).toBe(409);
      expect(await names()).toEqual(["Taken"]);
    });
  });
});
