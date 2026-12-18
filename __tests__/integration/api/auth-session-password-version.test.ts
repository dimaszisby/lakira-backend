import { authHeader, buildUserPayload } from "../helpers/test-utils.js";
import { appWith } from "../helpers/app-with.js";
import { buildAuthFeature } from "@/features/auth/feature.js";
import {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import type { PasswordHasher } from "@/features/auth/application/ports/PasswordHasher.js";
import { BcryptPasswordHasher } from "@/features/auth/infrastructure/providers/BcryptPasswordHasher.js";
import { APP_SHORT_NAME } from "@/config/app-name.js";
import { models } from "@/infrastructure/db/models.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";

/**
 * #387 (Z1 of the dated run of 2026-12-04), ADR-0109. A password change or reset ends
 * every session with one UPDATE, which cannot see a refresh token saved after it ran:
 * a login that verified the old password just before, a rotation, a switch made with
 * an access token from before. Each session now carries the version of the password it
 * was opened with, and a refresh refuses a stale one.
 */

const REFRESH_COOKIE_NAME = `${APP_SHORT_NAME}_refresh`;
const NEW_PASSWORD = "BrandNewPass123!";

class CapturingEmailSender implements EmailSender {
  public messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }
}

/**
 * The real hasher, except that one armed comparison waits at a gate: it stands for a
 * login whose bcrypt is still running while another request commits.
 */
class GatedHasher implements PasswordHasher {
  private inner = new BcryptPasswordHasher();
  private gate: Promise<void> | null = null;
  private open: (() => void) | null = null;
  private reached: (() => void) | null = null;
  waiting: Promise<void> = Promise.resolve();

  /** The next comparison waits, once it has its answer, until `release`. */
  hold(): void {
    this.gate = new Promise((resolve) => {
      this.open = resolve;
    });
    this.waiting = new Promise((resolve) => {
      this.reached = resolve;
    });
  }

  release(): void {
    this.open?.();
  }

  hash(raw: string): Promise<string> {
    return this.inner.hash(raw);
  }

  async compare(raw: string, hashed: string): Promise<boolean> {
    const result = await this.inner.compare(raw, hashed);
    const gate = this.gate;
    if (gate) {
      this.gate = null;
      this.reached?.();
      await gate;
    }
    return result;
  }
}

let sender: CapturingEmailSender;
let hasher: GatedHasher;
let api: ReturnType<typeof appWith>;

beforeEach(() => {
  sender = new CapturingEmailSender();
  hasher = new GatedHasher();
  api = appWith({
    auth: buildAuthFeature({ emailSender: sender, passwordHasher: hasher }),
  });
});

const refreshCookieOf = (res: { headers: Record<string, unknown> }): string => {
  const cookies = (res.headers["set-cookie"] as string[] | undefined) ?? [];
  const match = cookies
    .map((c) => c.match(new RegExp(`^${REFRESH_COOKIE_NAME}=([^;]+)`)))
    .find(Boolean);
  if (!match) throw new Error("no refresh cookie");
  return match[1]!;
};

const refreshWith = (cookie: string) =>
  api
    .post("/api/v1/auth/refresh")
    .set("Cookie", `${REFRESH_COOKIE_NAME}=${cookie}`);

const register = async () => {
  const payload = buildUserPayload();
  const res = await api.post("/api/v1/auth/register").send(payload);
  expect(res.status).toBe(201);
  return {
    payload,
    accessToken: res.body.data.token as string,
    userId: res.body.data.user.id as string,
  };
};

const changePassword = (accessToken: string, current: string) =>
  api
    .post("/api/v1/auth/change-password")
    .set("Authorization", authHeader(accessToken))
    .send({
      currentPassword: current,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });

/** A login with the old password whose comparison is held until `release`. */
const heldLogin = async (email: string, password: string) => {
  hasher.hold();
  const login = api.post("/api/v1/auth/login").send({ email, password });
  // Start it; supertest sends on then().
  const pending = login.then((res) => res);
  await hasher.waiting;
  return pending;
};

describe("a session opened with the old password cannot refresh after a change", () => {
  it("refuses a login that verified the old password while a change committed", async () => {
    const { payload, accessToken } = await register();

    const login = heldLogin(payload.email, payload.password);
    const pending = await Promise.race([
      login.then(() => "settled"),
      new Promise((resolve) => setTimeout(() => resolve("held"), 50)),
    ]);
    expect(pending).toBe("held");

    expect((await changePassword(accessToken, payload.password)).status).toBe(
      200,
    );
    hasher.release();
    const loggedIn = await login;
    expect(loggedIn.status).toBe(200);

    expect((await refreshWith(refreshCookieOf(loggedIn))).status).toBe(401);
  });

  it("refuses a login that verified the old password while a reset committed", async () => {
    const { payload } = await register();

    expect(
      (
        await api
          .post("/api/v1/auth/forgot-password")
          .send({ email: payload.email })
      ).status,
    ).toBe(200);
    await drainBackgroundTasks();
    const link = sender.messages.at(-1)!.text.match(/token=([^\s&]+)/)!;
    const token = decodeURIComponent(link[1]!);

    const login = heldLogin(payload.email, payload.password);
    const reset = await api.post("/api/v1/auth/reset-password").send({
      token,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });
    expect(reset.status).toBe(200);
    hasher.release();
    const loggedIn = await login;
    expect(loggedIn.status).toBe(200);

    expect((await refreshWith(refreshCookieOf(loggedIn))).status).toBe(401);
  });

  it("refuses a session whose version is behind the user's, and ends its family", async () => {
    const { payload, userId } = await register();
    const loggedIn = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: payload.password });
    const cookie = refreshCookieOf(loggedIn);
    // A token saved after the change's revocation: live, under the old version.
    await models.User.increment("passwordVersion", {
      by: 1,
      where: { id: userId },
    });

    expect((await refreshWith(cookie)).status).toBe(401);
    const live = await models.RefreshToken.count({
      where: { userId, revokedAt: null },
    });
    // The login's family ended; the registration's session, never used, is the one left.
    expect(live).toBe(1);
  });

  // Review H1: an access token from before the change lives out its TTL (ADR-0097),
  // but may not renew itself by switching, nor end the changed session by doing so.
  // Sent with the changed session's own cookie, so the refusal is the token's version,
  // not a missing cookie (ADR-0120).
  it("refuses a switch made with an access token from before the change, ending nothing", async () => {
    const { payload, accessToken, userId } = await register();

    const changed = await changePassword(accessToken, payload.password);
    expect(changed.status).toBe(200);
    const [membership] = await models.Membership.findAll({ where: { userId } });

    const switched = await api
      .post("/api/v1/auth/switch-org")
      .set("Authorization", authHeader(accessToken))
      .set("Cookie", `${REFRESH_COOKIE_NAME}=${refreshCookieOf(changed)}`)
      .send({ organizationId: membership!.organizationId });
    expect(switched.status).toBe(401);
    expect(switched.headers["set-cookie"]).toBeUndefined();

    // The session the change issued is still the user's.
    expect((await refreshWith(refreshCookieOf(changed))).status).toBe(200);
  });

  it("keeps the changing session, and a login with the new password, refreshing", async () => {
    const { payload, accessToken } = await register();

    const changed = await changePassword(accessToken, payload.password);
    expect(changed.status).toBe(200);
    expect((await refreshWith(refreshCookieOf(changed))).status).toBe(200);

    const fresh = await api
      .post("/api/v1/auth/login")
      .send({ email: payload.email, password: NEW_PASSWORD });
    expect(fresh.status).toBe(200);
    const once = await refreshWith(refreshCookieOf(fresh));
    expect(once.status).toBe(200);
    // And its rotation keeps working.
    expect((await refreshWith(refreshCookieOf(once))).status).toBe(200);
  });
});
