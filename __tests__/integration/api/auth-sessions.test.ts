import { env } from "@/config/envManager.js";
import { models } from "@/infrastructure/db/models.js";
import { IssueRefreshToken } from "@/features/auth/application/use-cases/IssueRefreshToken.js";
import { RotateRefreshToken } from "@/features/auth/application/use-cases/RotateRefreshToken.js";
import { MembershipRepositorySequelize } from "@/features/auth/infrastructure/persistence/MembershipRepositorySequelize.js";
import { RefreshTokenRepositorySequelize } from "@/features/auth/infrastructure/persistence/RefreshTokenRepositorySequelize.js";
import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { JwtTokenProvider } from "@/features/auth/infrastructure/providers/JwtTokenProvider.js";
import { RefreshTokenCrypto } from "@/features/auth/infrastructure/providers/RefreshTokenCrypto.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import {
  api,
  authHeader,
  buildUserPayload,
  createTestUser,
  sessionCookieOf,
  uniqueName,
} from "../helpers/test-utils.js";
import {
  createGate,
  openEveryGate,
  untilALockIsWaitedFor,
} from "../helpers/gate.js";

/**
 * #469, ADR-0131. A user sees the sessions that can still refresh, one per sign-in, and
 * ends one or all the others with their current password. The limits are read from the
 * settings: a developer's `.env` may hold others than the defaults.
 */

const LAPTOP = "Mozilla/5.0 (Macintosh) Laptop/1.0";
const PHONE = "Mozilla/5.0 (iPhone) Phone/2.0";
const DAY_MS = 24 * 60 * 60 * 1000;

type Session = {
  id: string;
  startedAt: string;
  lastUsedAt: string;
  userAgent: string | null;
  isCurrent: boolean;
};

const rawOf = (cookie: string) =>
  decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
const hashOf = (cookie: string) => new RefreshTokenCrypto().hash(rawOf(cookie));

const rowOf = async (cookie: string) => {
  const row = await models.RefreshToken.findOne({
    where: { tokenHash: hashOf(cookie) },
  });
  return row!;
};
const idOf = async (cookie: string) => (await rowOf(cookie)).familyId;

/** The session an access token names. */
const sidOf = (token: string) =>
  (
    JSON.parse(
      Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"),
    ) as { sid?: string }
  ).sid;

const login = async (
  payload: { email: string; password: string },
  userAgent = PHONE,
) => {
  const res = await api
    .post("/api/v1/auth/login")
    .set("User-Agent", userAgent)
    .send({ email: payload.email, password: payload.password });
  expect(res.status).toBe(200);
  return { token: res.body.data.token as string, cookie: sessionCookieOf(res) };
};

/** One user signed in twice, as on a laptop and a phone, and the ids of both sessions. */
const twoSessions = async () => {
  const { user, payload } = await createTestUser();
  await models.RefreshToken.destroy({ where: { userId: user.id } });
  const laptop = await login(payload, LAPTOP);
  const phone = await login(payload, PHONE);
  return {
    userId: user.id as string,
    payload,
    laptop: { ...laptop, id: await idOf(laptop.cookie) },
    phone: { ...phone, id: await idOf(phone.cookie) },
  };
};

const list = (token: string, cookie?: string) => {
  const req = api
    .get("/api/v1/auth/sessions")
    .set("Authorization", authHeader(token));
  return cookie ? req.set("Cookie", cookie) : req;
};

const sessionsOf = async (token: string, cookie?: string) => {
  const res = await list(token, cookie);
  expect(res.status).toBe(200);
  return res.body.data.sessions as Session[];
};

const end = (token: string, id: string, currentPassword: string) =>
  api
    .post(`/api/v1/auth/sessions/${id}/end`)
    .set("Authorization", authHeader(token))
    .send({ currentPassword });

const endOthers = (
  token: string,
  cookie: string | undefined,
  currentPassword: string,
) => {
  const req = api
    .post("/api/v1/auth/sessions/end-others")
    .set("Authorization", authHeader(token));
  return (cookie ? req.set("Cookie", cookie) : req).send({ currentPassword });
};

const refreshWith = (cookie: string) =>
  api.post("/api/v1/auth/refresh").set("Cookie", cookie);

const secondOrganizationFor = async (userId: string) => {
  const org = await models.Organization.create({
    name: "Second",
    slug: uniqueName("second").toLowerCase(),
  });
  await models.Membership.create({
    userId,
    organizationId: org.id,
    role: "member",
    status: "active",
    joinedAt: new Date(),
  });
  return org.id as string;
};

const switchOrg = async (
  session: { token: string; cookie: string },
  organizationId: string,
) => {
  const res = await api
    .post("/api/v1/auth/switch-org")
    .set("Authorization", authHeader(session.token))
    .set("Cookie", session.cookie)
    .send({ organizationId });
  expect(res.status).toBe(200);
  return { token: res.body.data.token as string, cookie: sessionCookieOf(res) };
};

afterEach(openEveryGate);

describe("GET /auth/sessions lists the caller's live sessions (#469)", () => {
  it("gives one entry per sign-in, the caller's own first", async () => {
    const { laptop, phone } = await twoSessions();

    const fromLaptop = await sessionsOf(laptop.token, laptop.cookie);
    const fromPhone = await sessionsOf(phone.token, phone.cookie);

    expect(fromLaptop).toEqual([
      expect.objectContaining({
        id: laptop.id,
        userAgent: LAPTOP,
        isCurrent: true,
      }),
      expect.objectContaining({
        id: phone.id,
        userAgent: PHONE,
        isCurrent: false,
      }),
    ]);
    expect(fromPhone.map((s) => [s.id, s.isCurrent])).toEqual([
      [phone.id, true],
      [laptop.id, false],
    ]);
  });

  it("without the refresh cookie marks none, most recently used first", async () => {
    const { laptop, phone } = await twoSessions();

    const sessions = await sessionsOf(laptop.token);

    expect(sessions.map((s) => [s.id, s.isCurrent])).toEqual([
      [phone.id, false],
      [laptop.id, false],
    ]);
  });

  it("marks none for another user's cookie", async () => {
    const { laptop } = await twoSessions();
    const stranger = await createTestUser();

    const sessions = await sessionsOf(laptop.token, stranger.cookie);

    expect(sessions).toHaveLength(2);
    expect(sessions.some((s) => s.isCurrent)).toBe(false);
  });

  it("keeps a session's id and start through a refresh and a switch, in every organization", async () => {
    const { userId, laptop, phone } = await twoSessions();
    const [before] = await sessionsOf(laptop.token, laptop.cookie);
    const refreshed = await refreshWith(laptop.cookie);
    expect(refreshed.status).toBe(200);
    const elsewhere = await switchOrg(
      {
        token: refreshed.body.data.token as string,
        cookie: sessionCookieOf(refreshed),
      },
      await secondOrganizationFor(userId),
    );

    const sessions = await sessionsOf(elsewhere.token, elsewhere.cookie);
    const newest = await rowOf(elsewhere.cookie);

    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({
      id: laptop.id,
      startedAt: before!.startedAt,
      lastUsedAt: newest.issuedAt.toISOString(),
      isCurrent: true,
    });
    expect(sessions[1]!.id).toBe(phone.id);
    // The first organization's session sees the one that moved to the second.
    expect(
      (await sessionsOf(phone.token, phone.cookie)).map((s) => s.id),
    ).toEqual([phone.id, laptop.id]);
  });

  // ADR-0148: what a session's wrong passwords are counted by.
  it("is named, by the id the list gives, in every access token it gets", async () => {
    const payload = buildUserPayload();
    const registered = await api.post("/api/v1/auth/register").send(payload);
    expect(registered.status).toBe(201);
    const row = await rowOf(sessionCookieOf(registered));
    expect(sidOf(registered.body.data.token as string)).toBe(row.familyId);

    const signedIn = await login(payload);
    const id = await idOf(signedIn.cookie);
    expect(id).not.toBe(row.familyId);
    expect(sidOf(signedIn.token)).toBe(id);

    const refreshed = await refreshWith(signedIn.cookie);
    expect(sidOf(refreshed.body.data.token as string)).toBe(id);

    const switched = await switchOrg(
      {
        token: refreshed.body.data.token as string,
        cookie: sessionCookieOf(refreshed),
      },
      await secondOrganizationFor(row.userId),
    );
    expect(sidOf(switched.token)).toBe(id);
  });

  it("knows its own session by a cookie already rotated away", async () => {
    const { laptop } = await twoSessions();
    expect((await refreshWith(laptop.cookie)).status).toBe(200);

    const [own] = await sessionsOf(laptop.token, laptop.cookie);

    expect(own).toMatchObject({ id: laptop.id, isCurrent: true });
  });

  it("returns no token, hash, address or anything else of the stored row", async () => {
    const { laptop } = await twoSessions();
    const row = await rowOf(laptop.cookie);

    const res = await list(laptop.token, laptop.cookie);

    for (const session of res.body.data.sessions) {
      expect(Object.keys(session).sort()).toEqual([
        "id",
        "isCurrent",
        "lastUsedAt",
        "startedAt",
        "userAgent",
      ]);
    }
    expect(row.ip).toBeTruthy();
    for (const secret of [rawOf(laptop.cookie), row.tokenHash, row.id]) {
      expect(res.text).not.toContain(secret);
    }
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("leaves out what a refresh would refuse: ended, expired, past a limit, an old password's", async () => {
    const { userId, payload, laptop, phone } = await twoSessions();
    const ended = await login(payload);
    await api.post("/api/v1/auth/logout").set("Cookie", ended.cookie);
    const expired = await login(payload);
    await models.RefreshToken.update(
      { expiresAt: new Date(Date.now() - 1000) },
      { where: { tokenHash: hashOf(expired.cookie) } },
    );
    // Stored under the older 30-day rule, with an end still to come (ADR-0130).
    const later = new Date(Date.now() + 5 * DAY_MS);
    const unused = await login(payload);
    await models.RefreshToken.update(
      {
        issuedAt: new Date(Date.now() - env.REFRESH_TOKEN_TTL_DAYS * DAY_MS),
        expiresAt: later,
      },
      { where: { tokenHash: hashOf(unused.cookie) } },
    );
    const old = await login(payload);
    const oldFamily = await idOf(old.cookie);
    expect((await refreshWith(old.cookie)).status).toBe(200);
    await models.RefreshToken.update(
      { issuedAt: new Date(Date.now() - env.SESSION_MAX_DAYS * DAY_MS) },
      { where: { tokenHash: hashOf(old.cookie) } },
    );
    await models.RefreshToken.update(
      { expiresAt: later },
      { where: { familyId: oldFamily, revokedAt: null } },
    );
    const stale = await login(payload);
    await models.RefreshToken.update(
      { passwordVersion: 7 },
      { where: { tokenHash: hashOf(stale.cookie) } },
    );

    const sessions = await sessionsOf(laptop.token, laptop.cookie);

    expect(sessions.map((s) => s.id)).toEqual([laptop.id, phone.id]);
    // The four that are only refused, not yet revoked, are what the filters are for.
    expect(
      await models.RefreshToken.count({ where: { userId, revokedAt: null } }),
    ).toBe(6);
  });

  it("lists nothing of another user's", async () => {
    const { laptop } = await twoSessions();
    const stranger = await createTestUser();

    const ids = (await sessionsOf(stranger.token, stranger.cookie)).map(
      (s) => s.id,
    );

    expect(ids).toEqual([await idOf(stranger.cookie)]);
    expect(ids).not.toContain(laptop.id);
  });

  it("holds at most 100, and the caller's own even when it is the oldest", async () => {
    const { userId, laptop } = await twoSessions();
    const now = Date.now();
    await models.RefreshToken.bulkCreate(
      Array.from({ length: 105 }, (_, i) => ({
        id: crypto.randomUUID(),
        userId,
        organizationId: null,
        familyId: crypto.randomUUID(),
        tokenHash: `${uniqueName("h")}-${i}`,
        issuedAt: new Date(now + i),
        expiresAt: new Date(now + DAY_MS),
        revokedAt: null,
        replacedById: null,
        userAgent: null,
        ip: null,
      })),
    );

    const sessions = await sessionsOf(laptop.token, laptop.cookie);

    expect(sessions).toHaveLength(100);
    expect(sessions[0]).toMatchObject({ id: laptop.id, isCurrent: true });
  });

  it("needs an access token", async () => {
    const { laptop } = await twoSessions();

    const res = await api
      .get("/api/v1/auth/sessions")
      .set("Cookie", laptop.cookie);

    expect(res.status).toBe(401);
  });
});

describe("POST /auth/sessions/{id}/end ends one session (#469)", () => {
  it("ends that one and no other", async () => {
    const { payload, laptop, phone } = await twoSessions();

    const res = await end(laptop.token, phone.id, payload.password);

    expect(res.status).toBe(200);
    expect(res.body.data).toBeNull();
    expect((await refreshWith(phone.cookie)).status).toBe(401);
    expect(
      (await sessionsOf(laptop.token, laptop.cookie)).map((s) => s.id),
    ).toEqual([laptop.id]);
    expect((await refreshWith(laptop.cookie)).status).toBe(200);
  });

  it("answers another user's id, an unknown one and an ended one alike, and ends nothing", async () => {
    const { payload, laptop, phone } = await twoSessions();
    const stranger = await createTestUser();
    expect((await end(laptop.token, phone.id, payload.password)).status).toBe(
      200,
    );

    const answers = [];
    for (const id of [
      await idOf(stranger.cookie),
      crypto.randomUUID(),
      phone.id,
    ]) {
      answers.push(await end(laptop.token, id, payload.password));
    }

    expect(answers.map((r) => r.status)).toEqual([404, 404, 404]);
    expect(new Set(answers.map((r) => r.text)).size).toBe(1);
    expect((await refreshWith(stranger.cookie)).status).toBe(200);
  });

  it("refuses a wrong password as a 400 on the field, and ends nothing", async () => {
    const { laptop, phone } = await twoSessions();

    const res = await end(laptop.token, phone.id, "not-the-password");

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "currentPassword" }),
    ]);
    expect((await refreshWith(phone.cookie)).status).toBe(200);
  });

  it("refuses an id that is not one, and a body with no password", async () => {
    const { payload, laptop, phone } = await twoSessions();

    const badId = await end(laptop.token, "not-an-id", payload.password);
    const noPassword = await api
      .post(`/api/v1/auth/sessions/${phone.id}/end`)
      .set("Authorization", authHeader(laptop.token))
      .send({});

    expect(badId.status).toBe(400);
    expect(noPassword.status).toBe(400);
    expect((await refreshWith(phone.cookie)).status).toBe(200);
  });

  it("ends the caller's own when asked to", async () => {
    const { payload, laptop, phone } = await twoSessions();

    const res = await end(laptop.token, laptop.id, payload.password);

    expect(res.status).toBe(200);
    expect((await refreshWith(laptop.cookie)).status).toBe(401);
    expect((await refreshWith(phone.cookie)).status).toBe(200);
  });

  // The accepted gap (ADR-0131, as ADR-0097 for a password change): the session cannot
  // refresh, but the access token it holds lives out ACCESS_TOKEN_TTL_SEC. It renews
  // nothing: a switch needs the refresh cookie, and that session's has ended.
  it("leaves the ended session's access token valid until it expires, renewing nothing", async () => {
    const { userId, payload, laptop, phone } = await twoSessions();
    const other = await secondOrganizationFor(userId);
    await end(laptop.token, phone.id, payload.password).expect(200);

    const profile = await api
      .get("/api/v1/auth/profile")
      .set("Authorization", authHeader(phone.token));
    const switched = await api
      .post("/api/v1/auth/switch-org")
      .set("Authorization", authHeader(phone.token))
      .set("Cookie", phone.cookie)
      .send({ organizationId: other });

    expect(profile.status).toBe(200);
    expect(switched.status).toBe(401);
  });
});

describe("POST /auth/sessions/end-others ends every session but the caller's (#469)", () => {
  it("leaves only the caller's, whatever organization the others are in", async () => {
    const { userId, payload, laptop, phone } = await twoSessions();
    const elsewhere = await switchOrg(
      await login(payload),
      await secondOrganizationFor(userId),
    );

    const res = await endOthers(laptop.token, laptop.cookie, payload.password);

    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect((await refreshWith(phone.cookie)).status).toBe(401);
    expect((await refreshWith(elsewhere.cookie)).status).toBe(401);
    expect(
      (await sessionsOf(laptop.token, laptop.cookie)).map((s) => s.id),
    ).toEqual([laptop.id]);
    expect((await refreshWith(laptop.cookie)).status).toBe(200);
  });

  it("leaves another user's sessions alone", async () => {
    const { payload, laptop } = await twoSessions();
    const stranger = await createTestUser();

    await endOthers(laptop.token, laptop.cookie, payload.password).expect(200);

    expect((await refreshWith(stranger.cookie)).status).toBe(200);
  });

  it("succeeds with no other session to end", async () => {
    const { token, cookie, payload } = await createTestUser();

    expect((await endOthers(token, cookie, payload.password)).status).toBe(200);
    expect((await refreshWith(cookie)).status).toBe(200);
  });

  it("answers 401 and ends nothing without a cookie of a session of the caller's that is open", async () => {
    const { payload, laptop, phone } = await twoSessions();
    const stranger = await createTestUser();
    const ended = await login(payload);
    await api.post("/api/v1/auth/logout").set("Cookie", ended.cookie);
    const name = laptop.cookie.slice(0, laptop.cookie.indexOf("="));

    for (const cookie of [
      undefined,
      `${name}=unknown`,
      stranger.cookie,
      ended.cookie,
    ]) {
      const res = await endOthers(laptop.token, cookie, payload.password);
      expect(res.status).toBe(401);
    }

    for (const cookie of [laptop.cookie, phone.cookie, stranger.cookie]) {
      expect((await refreshWith(cookie)).status).toBe(200);
    }
  });

  it("refuses a wrong password as a 400 on the field, and ends nothing", async () => {
    const { laptop, phone } = await twoSessions();

    const res = await endOthers(laptop.token, laptop.cookie, "wrong");

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "currentPassword" }),
    ]);
    expect((await refreshWith(phone.cookie)).status).toBe(200);
  });
});

describe("a session that is refreshing when it is ended (ADR-0124)", () => {
  /** The server's rotation, held once its transaction has read the token it rotates. */
  const heldRotation = (cookie: string) => {
    const gate = createGate();
    class HeldMemberships extends MembershipRepositorySequelize {
      override async findByUserAndOrg(
        ...args: Parameters<MembershipRepositorySequelize["findByUserAndOrg"]>
      ) {
        const membership = await super.findByUserAndOrg(...args);
        await gate.pass();
        return membership;
      }
    }
    const tokens = new RefreshTokenRepositorySequelize();
    const hasher = new RefreshTokenCrypto();
    const limits = {
      unusedDays: env.REFRESH_TOKEN_TTL_DAYS,
      totalDays: env.SESSION_MAX_DAYS,
    };
    const rotation = new RotateRefreshToken(
      tokens,
      new UserRepositorySequelize(),
      new HeldMemberships(),
      new JwtTokenProvider(),
      hasher,
      new IssueRefreshToken(tokens, hasher, limits),
      new SequelizeTransactionPort(),
      limits,
    ).execute({ rawToken: rawOf(cookie) });
    return { gate, rotation };
  };

  it.each(["end-others", "end"] as const)(
    "%s ends the token the refresh was issuing",
    async (operation) => {
      const { userId, payload, laptop, phone } = await twoSessions();
      const { gate, rotation } = heldRotation(phone.cookie);
      await gate.reached;

      const ending = (
        operation === "end"
          ? end(laptop.token, phone.id, payload.password)
          : endOthers(laptop.token, laptop.cookie, payload.password)
      ).then((res) => res);
      await untilALockIsWaitedFor();
      gate.open();
      const [rotated, ended] = await Promise.all([rotation, ending]);

      expect(ended.status).toBe(200);
      const name = phone.cookie.slice(0, phone.cookie.indexOf("="));
      expect(
        (await refreshWith(`${name}=${rotated.rawRefreshToken}`)).status,
      ).toBe(401);
      const live = await models.RefreshToken.findAll({
        where: { userId, revokedAt: null },
      });
      expect(live.map((t) => t.familyId)).toEqual([laptop.id]);
    },
  );
});

describe("the new operations refuse other methods", () => {
  it.each([
    ["post", "/api/v1/auth/sessions", "GET"],
    ["get", "/api/v1/auth/sessions/end-others", "POST"],
    [
      "delete",
      "/api/v1/auth/sessions/123e4567-e89b-42d3-a456-426614174000/end",
      "POST",
    ],
  ] as const)("%s %s answers 405", async (method, path, allowed) => {
    const res = await api[method](path);

    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe(`${allowed},OPTIONS`);
  });
});
