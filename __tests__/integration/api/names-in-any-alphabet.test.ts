import {
  api,
  authHeader,
  buildCategoryPayload,
  buildMetricPayload,
  createCategory,
  createMetric,
  createTestUser,
} from "../helpers/test-utils.js";

/**
 * #437 J46. A name's order and its uniqueness are Postgres's `lower()`, and the page cursor
 * and the metrics' duplicate check lowered in JavaScript, which differs on some letters: a
 * final sigma, a dotted I. The cursor then stood beside the row it was made from, so a page
 * repeated that row, and one row a page never got past it.
 */
const NAMES = ["Alpha", "ΣΑΣ", "ΟΔΟΣ", "İstanbul", "zulu"];

const RESOURCES: [
  string,
  (token: string, name: string) => Promise<unknown>,
  (name: string) => object,
][] = [
  [
    "metrics",
    (token, name) => createMetric(token, { name }),
    (name) => buildMetricPayload({ name }),
  ],
  [
    "metric-categories",
    (token, name) => createCategory(token, { name }),
    (name) => buildCategoryPayload({ name }),
  ],
];

describe.each(RESOURCES)("names on /%s", (resource, create, payload) => {
  it.each(["name", "-name"])(
    "gives each row once when a page holds one, by %s",
    async (sort) => {
      const { token } = await createTestUser();
      for (const name of NAMES) await create(token, name);

      const seen: string[] = [];
      let after: string | undefined;
      // One request more than there are rows, so a cursor that stands still ends too.
      for (let i = 0; i <= NAMES.length; i += 1) {
        const res = await api
          .get(`/api/v1/${resource}`)
          .query({ sort, limit: 1, ...(after ? { after } : {}) })
          .set("Authorization", authHeader(token));
        expect(res.status).toBe(200);
        seen.push(
          ...res.body.data.items.map((item: { name: string }) => item.name),
        );
        after = res.body.data.nextCursor ?? undefined;
        if (!after) break;
      }

      expect(after).toBeUndefined();
      expect([...seen].sort()).toEqual([...NAMES].sort());
    },
  );

  it("refuses the same name again, by the check and not by the index", async () => {
    const { token } = await createTestUser();
    await create(token, "ΣΑΣ");
    await create(token, "Alpha");
    const send = (method: "post" | "put", path: string, name: string) =>
      api[method](`/api/v1/${resource}${path}`)
        .set("Authorization", authHeader(token))
        .send(payload(name));
    const list = await api
      .get(`/api/v1/${resource}`)
      .query({ sort: "name" })
      .set("Authorization", authHeader(token));
    const [alpha, sigma] = list.body.data.items as { id: string }[];

    const again = await send("post", "", "ΣΑΣ");
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/already exists$/);
    const onto = await send("put", `/${alpha!.id}`, "ΣΑΣ");
    expect(onto.status).toBe(409);
    expect(onto.body.message).toMatch(/already exists$/);
    // Its own name, in another case and as it is, is not another row's.
    expect((await send("put", `/${sigma!.id}`, "Σας")).status).toBe(200);
    expect((await send("put", `/${alpha!.id}`, "ALPHA")).status).toBe(200);
    expect((await send("put", `/${alpha!.id}`, "ALPHA")).status).toBe(200);
  });

  // To JavaScript "ΣΑΣ" and "σας" are one name in two cases; to Postgres they are two names,
  // and "Σας" has the second. The check was skipped as a change of case only.
  it("checks a rename that only JavaScript takes for a change of case", async () => {
    const { token } = await createTestUser();
    await create(token, "Σας");
    await create(token, "ΣΑΣ");
    const list = await api
      .get(`/api/v1/${resource}`)
      .query({ sort: "createdAt" })
      .set("Authorization", authHeader(token));
    const [, capitals] = list.body.data.items as { id: string }[];

    const res = await api
      .put(`/api/v1/${resource}/${capitals!.id}`)
      .set("Authorization", authHeader(token))
      .send(payload("σας"));

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already exists$/);
  });
});
