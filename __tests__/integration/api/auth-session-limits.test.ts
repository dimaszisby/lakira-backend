import sequelize from "@/config/db.js";
import { env } from "@/config/envManager.js";
import { models } from "@/infrastructure/db/models.js";
import { RefreshTokenCrypto } from "@/features/auth/infrastructure/providers/RefreshTokenCrypto.js";
import {
  api,
  authHeader,
  createTestUser,
  sessionCookieOf,
} from "../helpers/test-utils.js";

/**
 * #468, ADR-0130. A session ends once it has gone unused for `REFRESH_TOKEN_TTL_DAYS`,
 * or `SESSION_MAX_DAYS` after its sign-in however much it is used. The sign-in is its
 * family's first token. Time passes here by moving the family's own dates back, so every
 * token is one the server issued. The steps follow the settings: a developer's `.env` may
 * hold others than the defaults.
 */

const UNUSED = env.REFRESH_TOKEN_TTL_DAYS;
const TOTAL = env.SESSION_MAX_DAYS;
const DAY_SEC = 24 * 60 * 60;
const HOUR = 1 / 24;

const hashOf = (cookie: string) =>
  new RefreshTokenCrypto().hash(cookie.slice(cookie.indexOf("=") + 1));

/** As if `days` had gone by for this session, and for no other. */
const pass = async (cookie: string, days: number) => {
  await sequelize.query(
    `UPDATE refresh_tokens
        SET issued_at = issued_at - make_interval(secs => :secs),
            expires_at = expires_at - make_interval(secs => :secs)
      WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = :hash)`,
    { replacements: { secs: days * DAY_SEC, hash: hashOf(cookie) } },
  );
};

const refreshWith = (cookie: string) =>
  api.post("/api/v1/auth/refresh").set("Cookie", cookie);

const refreshed = async (cookie: string) => {
  const res = await refreshWith(cookie);
  expect(res.status).toBe(200);
  return sessionCookieOf(res);
};

/** The session `days` after sign-in, refreshed often enough never to go unused. */
const usedFor = async (signedIn: string, days: number) => {
  let cookie = signedIn;
  let age = 0;
  while (days - age >= UNUSED) {
    await pass(cookie, UNUSED - 1);
    age += UNUSED - 1;
    cookie = await refreshed(cookie);
  }
  await pass(cookie, days - age);
  return cookie;
};

const maxAgeOf = (res: { headers: Record<string, unknown> }) => {
  const [cookie] = res.headers["set-cookie"] as string[];
  return Number(/;\s*Max-Age=(\d+)/i.exec(cookie!)?.[1]);
};

const familyOf = async (cookie: string) => {
  const token = await models.RefreshToken.findOne({
    where: { tokenHash: hashOf(cookie) },
  });
  return models.RefreshToken.findAll({
    where: { familyId: token!.familyId },
    order: [["issuedAt", "ASC"]],
  });
};

const switchTo = async (token: string, userId: string, cookie: string) => {
  const membership = await models.Membership.findOne({ where: { userId } });
  return api
    .post("/api/v1/auth/switch-org")
    .set("Authorization", authHeader(token))
    .set("Cookie", cookie)
    .send({ organizationId: membership!.organizationId });
};

describe("a session unused for its limit ends (#468)", () => {
  it("refreshes just inside the limit", async () => {
    const { cookie } = await createTestUser();
    await pass(cookie, UNUSED - HOUR);

    expect((await refreshWith(cookie)).status).toBe(200);
  });

  it("is refused at the limit, with an expired token's answer, and ends", async () => {
    const { cookie } = await createTestUser();
    await pass(cookie, UNUSED);
    const other = await createTestUser();
    await models.RefreshToken.update(
      { expiresAt: new Date(Date.now() - 1000) },
      { where: { tokenHash: hashOf(other.cookie) } },
    );

    const res = await refreshWith(cookie);
    const expired = await refreshWith(other.cookie);

    expect(res.status).toBe(401);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(expired.status).toBe(401);
    expect(res.body.message).toBe(expired.body.message);
    expect(Object.keys(res.body)).toEqual(Object.keys(expired.body));
    expect((await familyOf(cookie))[0]!.revokedAt).not.toBeNull();
  });

  // A session from before the limits: its row was stored with a later end.
  it("holds a token stored with a longer life to the limit", async () => {
    const { cookie } = await createTestUser();
    await models.RefreshToken.update(
      { expiresAt: new Date(Date.now() + (UNUSED + 16) * DAY_SEC * 1000) },
      { where: { tokenHash: hashOf(cookie) } },
    );
    await pass(cookie, UNUSED + 1);

    expect((await refreshWith(cookie)).status).toBe(401);
  });

  it("leaves the user's other session alone", async () => {
    const { cookie, payload } = await createTestUser();
    const login = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    await pass(cookie, UNUSED);

    expect((await refreshWith(cookie)).status).toBe(401);
    expect((await refreshWith(sessionCookieOf(login))).status).toBe(200);
  });
});

describe("a session ends a fixed time after its sign-in (#468)", () => {
  it("is refused at a refresh, however recently it was used", async () => {
    const { cookie } = await createTestUser();
    const nearlyOver = await usedFor(cookie, TOTAL - HOUR);
    const last = await refreshed(nearlyOver);
    await pass(last, HOUR);

    expect((await refreshWith(last)).status).toBe(401);
  });

  it("is refused at an organization switch too", async () => {
    const { token, user, cookie } = await createTestUser();
    const last = await usedFor(cookie, TOTAL);

    const res = await switchTo(token, user.id, last);

    expect(res.status).toBe(401);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it.each(["refresh", "switch"] as const)(
    "gives the token of a %s, a day before the end, that day and no more",
    async (via) => {
      const { token, user, cookie } = await createTestUser();
      const last = await usedFor(cookie, TOTAL - 1);

      const res =
        via === "refresh"
          ? await refreshWith(last)
          : await switchTo(token, user.id, last);

      expect(res.status).toBe(200);
      const family = await familyOf(sessionCookieOf(res));
      const end = family[0]!.issuedAt.getTime() + TOTAL * DAY_SEC * 1000;
      expect(family.at(-1)!.expiresAt.getTime()).toBe(end);
      // The cookie never outlasts the session, and is not cut short either.
      expect(maxAgeOf(res)).toBeLessThanOrEqual(DAY_SEC);
      expect(maxAgeOf(res)).toBeGreaterThan(DAY_SEC - 60);
    },
  );

  it("counts again from a password change, which asks for the password", async () => {
    const { token, cookie, payload } = await createTestUser();
    const old = await usedFor(cookie, TOTAL - 1);
    const change = await api
      .post("/api/v1/auth/change-password")
      .set("Authorization", authHeader(token))
      .set("Cookie", old)
      .send({
        currentPassword: payload.password,
        password: "BrandNewPass123!",
        passwordConfirmation: "BrandNewPass123!",
      });
    expect(change.status).toBe(200);
    const changed = sessionCookieOf(change);

    await pass(changed, Math.min(2, UNUSED - HOUR));

    expect((await refreshWith(changed)).status).toBe(200);
  });
});

describe("a new session's cookie (#468)", () => {
  it("lasts the unused limit", async () => {
    const { payload } = await createTestUser();
    const res = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });

    expect(maxAgeOf(res)).toBeLessThanOrEqual(UNUSED * DAY_SEC);
    expect(maxAgeOf(res)).toBeGreaterThan(UNUSED * DAY_SEC - 60);
  });
});
