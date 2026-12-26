import { BcryptPasswordHasher } from "@/features/shared/auth/infrastructure/providers/BcryptPasswordHasher.js";
import { createUserRow } from "../helpers/db-fixtures.js";
import {
  api,
  authHeader,
  buildUserPayload,
  createTestUser,
  markEmailVerified,
} from "../helpers/test-utils.js";

/**
 * #317 Y10 (kit D-04): an email is at most 254 characters everywhere, and a new
 * password at most 72 bytes, bcrypt's limit. A longer email reached the
 * VARCHAR(255) column and answered 500; a longer password was silently cut.
 * Login takes a password of any length, so one set before the cap still works.
 */

// Every part of it is within its own limit, so only the whole is too long (#509).
const LONG_EMAIL = `jane@${`${"b".repeat(60)}.`.repeat(5)}com`;
// 25 characters, 75 bytes: under any character limit, over the byte limit.
const MULTIBYTE_73_PLUS = "€".repeat(25);
const BYTES_72 = "€".repeat(24);

const fields = (res: { body: { errors?: { field: string }[] } }) =>
  (res.body.errors ?? []).map((e) => e.field);

describe("credential limits (#317 Y10)", () => {
  it("refuses an email over 254 characters at registration with 400, not 500", async () => {
    const res = await api
      .post("/api/v1/auth/register")
      .send(buildUserPayload({ email: LONG_EMAIL }));

    expect(res.status).toBe(400);
    expect(fields(res)).toContain("email");
  });

  it("refuses an email over 254 characters at login with 400", async () => {
    const res = await api
      .post("/api/v1/auth/login")
      .send({ email: LONG_EMAIL, password: "Password123!" });

    expect(res.status).toBe(400);
    expect(fields(res)).toEqual(["email"]);
  });

  it.each([
    ["73 ASCII bytes", "a".repeat(73)],
    ["25 three-byte characters", MULTIBYTE_73_PLUS],
  ])("refuses a password of %s at registration", async (_label, password) => {
    const res = await api
      .post("/api/v1/auth/register")
      .send(buildUserPayload({ password, passwordConfirmation: password }));

    expect(res.status).toBe(400);
    expect(fields(res)).toContain("password");
  });

  it("accepts a password of exactly 72 bytes at registration", async () => {
    const res = await api.post("/api/v1/auth/register").send(
      buildUserPayload({
        password: BYTES_72,
        passwordConfirmation: BYTES_72,
      }),
    );

    expect(res.status).toBe(201);
  });

  it("refuses a new password over 72 bytes on change-password", async () => {
    const { token, payload } = await createTestUser();
    const password = "a".repeat(73);

    const res = await api
      .post("/api/v1/auth/change-password")
      .set("Authorization", authHeader(token))
      .send({
        currentPassword: payload.password,
        password,
        passwordConfirmation: password,
      });

    expect(res.status).toBe(400);
    expect(fields(res)).toEqual(["password"]);
  });

  it("refuses a new password over 72 bytes on reset-password", async () => {
    const password = "a".repeat(73);

    const res = await api.post("/api/v1/auth/reset-password").send({
      token: "any-token",
      password,
      passwordConfirmation: password,
    });

    expect(res.status).toBe(400);
    expect(fields(res)).toEqual(["password"]);
  });

  it("judges a login password of any length, so it answers 401, not 400", async () => {
    const { payload } = await createTestUser();

    const res = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: "a".repeat(300) });

    expect(res.status).toBe(401);
  });
});

/**
 * #509 (ADR-0146): the request schemas let through addresses the user model refuses. A
 * registration with one answered 500; an email change or an invite was accepted and mailed.
 */
describe("an address the account cannot hold (#509)", () => {
  const ADDRESSES = [
    ["65 characters before the @", `${"a".repeat(65)}@example.com`],
    ["a domain part that ends in a hyphen", "jane@example-.com"],
    ["a domain part of 64 characters", `jane@${"b".repeat(64)}.com`],
  ];

  it.each(ADDRESSES)(
    "is refused with 400 on every route: %s",
    async (_, email) => {
      const { token, payload, user } = await createTestUser();
      await markEmailVerified(user.id as string);
      const { organizationId } = JSON.parse(
        Buffer.from(token.split(".")[1]!, "base64url").toString(),
      ) as { organizationId: string };

      const answers = {
        register: await api
          .post("/api/v1/auth/register")
          .send(buildUserPayload({ email })),
        login: await api
          .post("/api/v1/auth/login")
          .send({ email, password: payload.password }),
        forgotPassword: await api
          .post("/api/v1/auth/forgot-password")
          .send({ email }),
        changeEmail: await api
          .post("/api/v1/auth/change-email")
          .set("Authorization", authHeader(token))
          .send({ email, currentPassword: payload.password }),
        invite: await api
          .post(`/api/v1/organizations/${organizationId}/invites`)
          .set("Authorization", authHeader(token))
          .send({ email, role: "member" }),
      };

      const refused = { status: 400, fields: ["email"] };
      expect(
        Object.fromEntries(
          Object.entries(answers).map(([route, res]) => [
            route,
            { status: res.status, fields: fields(res) },
          ]),
        ),
      ).toEqual({
        register: refused,
        login: refused,
        forgotPassword: refused,
        changeEmail: refused,
        invite: refused,
      });
    },
  );
});

/**
 * #467 (ADR-0129): a new password is at least 8 characters. Login keeps its own,
 * lower minimum, so a 6 or 7 character password set before still signs in.
 */
describe("the new password's minimum (#467)", () => {
  const SHORT = "Abcde1!";
  const MINIMUM = "Abcdef1!";

  it("refuses 7 characters at registration and accepts 8", async () => {
    const register = (password: string) =>
      api
        .post("/api/v1/auth/register")
        .send(buildUserPayload({ password, passwordConfirmation: password }));

    const refused = await register(SHORT);
    expect(refused.status).toBe(400);
    expect(refused.body.errors).toContainEqual(
      expect.objectContaining({
        field: "password",
        message: "Password must be at least 8 characters",
      }),
    );

    expect((await register(MINIMUM)).status).toBe(201);
  });

  it("refuses 7 characters on change-password and accepts 8", async () => {
    const { token, payload } = await createTestUser();
    const change = (password: string) =>
      api
        .post("/api/v1/auth/change-password")
        .set("Authorization", authHeader(token))
        .send({
          currentPassword: payload.password,
          password,
          passwordConfirmation: password,
        });

    const refused = await change(SHORT);
    expect(refused.status).toBe(400);
    expect(fields(refused)).toContain("password");

    expect((await change(MINIMUM)).status).toBe(200);
  });

  it("refuses 7 characters on reset-password", async () => {
    const res = await api.post("/api/v1/auth/reset-password").send({
      token: "any-token",
      password: SHORT,
      passwordConfirmation: SHORT,
    });

    expect(res.status).toBe(400);
    expect(fields(res)).toContain("password");
  });

  it.each(["Abcd1!", SHORT])(
    "signs in with %s, set before the minimum rose, and can replace it",
    async (password) => {
      const email = `short-${password.length}@example.com`;
      await createUserRow({
        email,
        password,
      });

      const login = await api
        .post("/api/v1/auth/login")
        .send({ email, password });
      expect(login.status).toBe(200);

      const change = await api
        .post("/api/v1/auth/change-password")
        .set("Authorization", authHeader(login.body.data.token))
        .send({
          currentPassword: password,
          password: MINIMUM,
          passwordConfirmation: MINIMUM,
        });
      expect(change.status).toBe(200);
    },
  );
});
