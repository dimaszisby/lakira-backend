import {
  api,
  authHeader,
  buildUserPayload,
  createTestUser,
} from "../helpers/test-utils.js";

/**
 * #317 Y10 (kit D-04): an email is at most 254 characters everywhere, and a new
 * password at most 72 bytes, bcrypt's limit. A longer email reached the
 * VARCHAR(255) column and answered 500; a longer password was silently cut.
 * Login takes a password of any length, so one set before the cap still works.
 */

const LONG_EMAIL = `${"a".repeat(300)}@example.com`;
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
