import { models } from "@/infrastructure/db/models.js";
import { RefreshTokenCrypto } from "@/features/auth/infrastructure/providers/RefreshTokenCrypto.js";
import {
  api,
  authHeader,
  buildUserPayload,
  sessionCookieOf,
} from "../helpers/test-utils.js";

/**
 * #435 J4. A session keeps the `User-Agent` and the address it was opened from. The client
 * writes the first, and the second too when it reaches the app past the proxy, so neither
 * may be too long for its column: a header of 513 characters made every sign-in answer 500.
 */
const LONG = "A".repeat(600);

type Answer = { headers: Record<string, unknown> };

const rowOf = async (res: Answer) => {
  const cookie = sessionCookieOf(res);
  const raw = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
  const row = await models.RefreshToken.findOne({
    where: { tokenHash: new RefreshTokenCrypto().hash(raw) },
  });
  return row!;
};

const register = async () => {
  const payload = buildUserPayload();
  const res = await api.post("/api/v1/auth/register").send(payload);
  expect(res.status).toBe(201);
  return { payload, res, token: res.body.data.token as string };
};

describe("the client a session was opened from", () => {
  it.each([
    [512, 512],
    [513, 512],
    [600, 512],
  ])(
    "signs in with a User-Agent of %d characters, and keeps %d",
    async (sent, kept) => {
      const { payload } = await register();

      const res = await api
        .post("/api/v1/auth/login")
        .set("User-Agent", "A".repeat(sent))
        .send({ email: payload.email, password: payload.password });

      expect(res.status).toBe(200);
      expect((await rowOf(res)).userAgent).toBe("A".repeat(kept));
    },
  );

  it("registers with a long one", async () => {
    const res = await api
      .post("/api/v1/auth/register")
      .set("User-Agent", LONG)
      .send(buildUserPayload());

    expect(res.status).toBe(201);
    expect((await rowOf(res)).userAgent).toHaveLength(512);
  });

  it("refreshes, switches organization and changes the password with a long one", async () => {
    const { payload, res: registered, token } = await register();
    const organizationId = (await rowOf(registered)).organizationId;

    const refreshed = await api
      .post("/api/v1/auth/refresh")
      .set("Cookie", sessionCookieOf(registered))
      .set("User-Agent", LONG);
    expect(refreshed.status).toBe(200);
    expect((await rowOf(refreshed)).userAgent).toHaveLength(512);

    const switched = await api
      .post("/api/v1/auth/switch-org")
      .set("Authorization", authHeader(token))
      .set("Cookie", sessionCookieOf(refreshed))
      .set("User-Agent", LONG)
      .send({ organizationId });
    expect(switched.status).toBe(200);
    expect((await rowOf(switched)).userAgent).toHaveLength(512);

    const password = "An0ther!Passw0rd";
    const changed = await api
      .post("/api/v1/auth/change-password")
      .set("Authorization", authHeader(token))
      .set("User-Agent", LONG)
      .send({
        currentPassword: payload.password,
        password,
        passwordConfirmation: password,
      });
    expect(changed.status).toBe(200);
    expect((await rowOf(changed)).userAgent).toHaveLength(512);
  });

  it.each([
    ["an IPv4 address", "203.0.113.7", "203.0.113.7"],
    ["an IPv6 address", "2001:db8::7", "2001:db8::7"],
    ["text that is no address", "B".repeat(60), null],
    ["an address with a long zone", `fe80::1%${"z".repeat(60)}`, "fe80::1"],
  ])("signs in from %s", async (_what, forwarded, kept) => {
    const { payload } = await register();

    const res = await api
      .post("/api/v1/auth/login")
      .set("X-Forwarded-For", forwarded)
      .send({ email: payload.email, password: payload.password });

    expect(res.status).toBe(200);
    expect((await rowOf(res)).ip).toBe(kept);
  });
});
