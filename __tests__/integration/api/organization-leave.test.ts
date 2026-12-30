import { randomUUID } from "node:crypto";
import { QueryTypes, Transaction } from "sequelize";
import type { MembershipRole } from "@/features/auth/domain/entities/Membership.js";
import sequelize from "@/config/db.js";
import { models } from "@/infrastructure/db/models.js";
import {
  api,
  authHeader,
  // example-domain:start
  createMetric,
  // example-domain:end
  createTestUser,
  sessionCookieOf,
} from "../helpers/test-utils.js";

/**
 * #540, ADR-0155. Anyone but the last owner may leave an organization by themselves. The
 * session that asked goes on in another organization of theirs, or in a new, empty one.
 */

type Session = { token: string; cookie: string };
type Person = Session & {
  id: string;
  email: string;
  username: string;
  password: string;
  /** The organization they registered with, where their session starts. */
  home: string;
};

const person = async (): Promise<Person> => {
  const { token, cookie, user, payload } = await createTestUser();
  const { organizationId } = await models.Membership.findOne({
    where: { userId: user.id },
    rejectOnEmpty: true,
  });
  return {
    token,
    cookie,
    id: user.id as string,
    email: payload.email,
    username: payload.username,
    password: payload.password,
    home: organizationId,
  };
};

/** Adds someone to an organization, and returns their membership's id. */
const join = async (
  who: Person,
  organizationId: string,
  role: MembershipRole = "member",
  joinedAt = new Date(),
): Promise<string> => {
  const row = await models.Membership.create({
    userId: who.id,
    organizationId,
    role,
    status: "active",
    joinedAt,
  });
  return row.id;
};

const post = (path: string, session: Partial<Session>, body: object = {}) => {
  const request = api.post(path);
  if (session.token) request.set("Authorization", authHeader(session.token));
  if (session.cookie) request.set("Cookie", session.cookie);
  return request.send(body).then((res) => res);
};

const sessionOf = (res: Awaited<ReturnType<typeof post>>): Session => ({
  token: res.body.data.token as string,
  cookie: sessionCookieOf(res),
});

/** The person, with their session in that organization. */
const inside = async <P extends Session>(
  who: P,
  organizationId: string,
): Promise<P> => {
  const res = await post("/api/v1/auth/switch-org", who, { organizationId });
  expect(res.status).toBe(200);
  return { ...who, ...sessionOf(res) };
};

const leave = (session: Partial<Session>, organizationId: string) =>
  post("/api/v1/auth/leave-org", session, { organizationId });

const refresh = ({ cookie }: Session) =>
  post("/api/v1/auth/refresh", { cookie });

/** What `GET /organizations` says about the caller's. */
const organizationsOf = async ({ token }: Session) => {
  const res = await api
    .get("/api/v1/organizations")
    .set("Authorization", authHeader(token));
  expect(res.status).toBe(200);
  return res.body.data.organizations as {
    organizationId: string;
    name: string;
    role: string;
    isCurrent: boolean;
  }[];
};
const currentOf = async (session: Session) =>
  (await organizationsOf(session)).find(({ isCurrent }) => isCurrent)
    ?.organizationId;

const membersOf = async (organizationId: string) =>
  (await models.Membership.findAll({ where: { organizationId } }))
    .map(({ userId }) => userId)
    .sort();

/** Waits until this many statements in the database wait for a lock. */
const untilWaiting = async (count: number) => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const [row] = await sequelize.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      { type: QueryTypes.SELECT },
    );
    if (row!.waiting >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Fewer than ${count} statements waited for a lock.`);
};

/**
 * Holds an organization's owners while requests arrive, each once the one before it
 * waits for a lock, and returns their answers: so they do meet, in that order.
 */
const whileOwnersAreHeld = async <T>(
  organizationId: string,
  requests: (() => Promise<T>)[],
): Promise<T[]> => {
  const sending = await sequelize.transaction(async (transaction) => {
    await models.Membership.findAll({
      where: { organizationId, role: "owner" },
      order: [["id", "ASC"]],
      lock: Transaction.LOCK.UPDATE,
      transaction,
    });
    const started: Promise<T>[] = [];
    for (const request of requests) {
      started.push(request());
      await untilWaiting(started.length);
    }
    return started;
  });
  return Promise.all(sending);
};

describe("leaving an organization", () => {
  it.each(["member", "admin", "owner"] as const)(
    "lets a person with the role %s out, and their session go on in their own",
    async (role) => {
      const host = await person();
      const guest = await person();
      await join(guest, host.home, role);
      const there = await inside(guest, host.home);

      const res = await leave(there, host.home);

      expect(res.status).toBe(200);
      expect(await membersOf(host.home)).toEqual([host.id]);
      const next = sessionOf(res);
      expect(await currentOf(next)).toBe(guest.home);
      const refreshed = await refresh(next);
      expect(refreshed.status).toBe(200);
      expect(await currentOf(sessionOf(refreshed))).toBe(guest.home);
      // What they held for the organization they left is worth nothing at once.
      const before = await api
        .get("/api/v1/auth/profile")
        .set("Authorization", authHeader(there.token));
      expect(before.status).toBe(401);
    },
  );

  it("goes to the organization they have been in the longest, as a sign-in does", async () => {
    const [older, newer, left] = [
      await person(),
      await person(),
      await person(),
    ];
    const guest = await person();
    await models.Membership.destroy({ where: { userId: guest.id } });
    const day = (n: number) => new Date(Date.UTC(2026, 0, n));
    // Neither the first row made nor the last.
    await join(guest, newer.home, "member", day(3));
    await join(guest, older.home, "member", day(1));
    await join(guest, left.home, "member", day(2));
    const signedIn = await post("/api/v1/auth/login", {}, guest);
    const there = await inside(sessionOf(signedIn), left.home);

    const res = await leave(there, left.home);

    expect(res.status).toBe(200);
    expect(await currentOf(sessionOf(res))).toBe(older.home);
    expect(await currentOf(sessionOf(signedIn))).toBe(older.home);
  });

  it("gives a person who leaves their only one a new, empty one of their own", async () => {
    const first = await person();
    const next = await person();
    // example-domain:start
    await createMetric(first.token);
    // example-domain:end
    const theirs = await join(next, first.home);
    const own = await models.Membership.findOne({
      where: { userId: first.id },
      rejectOnEmpty: true,
    });

    // The handover this is for: make an owner, then leave without asking them.
    const handover = await post(
      `/api/v1/memberships/${theirs}/make-owner`,
      first,
      { currentPassword: first.password },
    );
    expect(handover.status).toBe(200);
    const res = await leave(first, first.home);

    expect(res.status).toBe(200);
    const session = sessionOf(res);
    const [fresh, ...others] = await organizationsOf(session);
    expect(others).toEqual([]);
    expect(fresh).toMatchObject({
      name: first.username,
      role: "owner",
      isCurrent: true,
    });
    expect(fresh!.organizationId).not.toBe(first.home);
    expect((await refresh(session)).status).toBe(200);
    expect(await models.Membership.findByPk(own.id)).toBeNull();
    // example-domain:start
    // What they recorded stays with the organization they left.
    const metrics = await models.Metric.findAll({
      where: { userId: first.id },
    });
    expect(metrics.map(({ organizationId }) => organizationId)).toEqual([
      first.home,
    ]);
    // example-domain:end
    expect((await post("/api/v1/auth/login", {}, first)).status).toBe(200);
  });

  it("ends the invites they sent there and the one that waits for them", async () => {
    const host = await person();
    const guest = await person();
    await join(guest, host.home, "admin");
    const invite = (
      email: string,
      invitedByUserId: string,
      organizationId = host.home,
    ) =>
      models.OrganizationInvite.create({
        organizationId,
        email,
        role: "member",
        tokenHash: randomUUID(),
        invitedByUserId,
        inviterPasswordVersion: 0,
        expiresAt: new Date(Date.now() + 60_000),
      });
    await invite("sent-by-guest@example.com", guest.id);
    await invite(guest.email, host.id);
    const kept = [
      await invite("sent-by-host@example.com", host.id),
      await invite("sent-elsewhere@example.com", guest.id, guest.home),
    ];

    const res = await leave(await inside(guest, host.home), host.home);

    expect(res.status).toBe(200);
    const left = await models.OrganizationInvite.findAll({
      where: { organizationId: [host.home, guest.home] },
    });
    expect(left.map(({ id }) => id).sort()).toEqual(
      kept.map(({ id }) => id).sort(),
    );
  });

  it("ends their other sessions there, and leaves the ones elsewhere", async () => {
    const host = await person();
    const guest = await person();
    await join(guest, host.home);
    const signIn = async () =>
      sessionOf(await post("/api/v1/auth/login", {}, guest));
    const alsoThere = await inside(await signIn(), host.home);
    const elsewhere = await signIn();

    const res = await leave(await inside(guest, host.home), host.home);

    expect(res.status).toBe(200);
    expect((await refresh(alsoThere)).status).toBe(401);
    expect((await refresh(elsewhere)).status).toBe(200);
  });
});

describe("what is refused, with nothing changed", () => {
  it("the last owner, who is told what to do first", async () => {
    const owner = await person();
    await join(await person(), owner.home, "admin");
    const before = await membersOf(owner.home);

    const res = await leave(owner, owner.home);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(
      "The last owner cannot leave the organization: make someone else an owner first",
    );
    expect(await membersOf(owner.home)).toEqual(before);
    // The same cookie still works, so the session was not moved.
    expect((await refresh(owner)).status).toBe(200);
  });

  it("an organization that is not the open one, theirs or not", async () => {
    const host = await person();
    const guest = await person();
    await join(guest, host.home);
    const stranger = await person();

    // The session is in their own: an old browser tab may still show the other.
    for (const id of [host.home, stranger.home, randomUUID()]) {
      const res = await leave(guest, id);
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(
        "Forbidden: not the organization this session is in",
      );
    }
    expect(await membersOf(host.home)).toEqual([host.id, guest.id].sort());
    expect((await refresh(guest)).status).toBe(200);
  });

  it.each([
    ["no cookie", async () => undefined],
    ["someone else's cookie", async () => (await person()).cookie],
    [
      "the cookie of a session that ended",
      async (there: Person) => {
        const { cookie } = sessionOf(
          await post("/api/v1/auth/login", {}, there),
        );
        const ended = await post("/api/v1/auth/logout", { ...there, cookie });
        expect(ended.status).toBe(200);
        return cookie;
      },
    ],
  ])("%s", async (_case, cookieFor) => {
    const host = await person();
    const guest = await person();
    await join(guest, host.home);
    const there = await inside(guest, host.home);
    const cookie = await cookieFor(there);

    const res = await leave({ token: there.token, cookie }, host.home);

    expect(res.status).toBe(401);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(await membersOf(host.home)).toEqual([host.id, guest.id].sort());
    expect((await refresh(there)).status).toBe(200);
  });

  it("an access token from before a password change", async () => {
    const host = await person();
    const guest = await person();
    await join(guest, host.home);
    const there = await inside(guest, host.home);
    const changed = await post("/api/v1/auth/change-password", there, {
      currentPassword: guest.password,
      password: "Another-password-1!",
      passwordConfirmation: "Another-password-1!",
    });
    expect(changed.status).toBe(200);

    const res = await leave(
      { token: there.token, cookie: sessionCookieOf(changed) },
      host.home,
    );

    expect(res.status).toBe(401);
    expect(await membersOf(host.home)).toEqual([host.id, guest.id].sort());
  });

  it("no organization named", async () => {
    const guest = await person();

    const res = await post("/api/v1/auth/leave-org", guest, {});

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "organizationId" }),
    ]);
  });
});

describe("requests that meet", () => {
  it("keeps an owner when the two there leave", async () => {
    const first = await person();
    const second = await person();
    await join(second, first.home, "owner");
    const there = await inside(second, first.home);

    const answers = await whileOwnersAreHeld(first.home, [
      () => leave(first, first.home),
      () => leave(there, first.home),
    ]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(await membersOf(first.home)).toHaveLength(1);
    // The one who stays still has the session they asked with.
    const stays = answers[0]!.status === 400 ? first : there;
    expect((await refresh(stays)).status).toBe(200);
  });

  it.each(["leave", "removal"])(
    "leaves one organization to a person whose leave meets their removal, the %s first",
    async (which) => {
      const host = await person();
      const guest = await person();
      const membership = await join(guest, host.home);
      const there = await inside(guest, host.home);
      await models.Membership.destroy({
        where: { userId: guest.id, organizationId: guest.home },
      });
      const requests = [
        () => leave(there, host.home),
        () =>
          api
            .delete(`/api/v1/memberships/${membership}`)
            .set("Authorization", authHeader(host.token))
            .then((res) => res),
      ];
      if (which === "removal") requests.reverse();

      const answers = await whileOwnersAreHeld(host.home, requests);

      // Whichever is second finds the membership gone.
      expect(answers.map(({ status }) => status)).toEqual([
        200,
        which === "leave" ? 404 : 401,
      ]);
      const left = await models.Membership.findAll({
        where: { userId: guest.id },
      });
      expect(left.map(({ role }) => role)).toEqual(["owner"]);
      expect(await membersOf(host.home)).toEqual([host.id]);
      expect((await post("/api/v1/auth/login", {}, guest)).status).toBe(200);
    },
  );

  // A password change takes the sessions, then the person's row (ADR-0097).
  it("does not deadlock with a password change", async () => {
    const host = await person();
    const guest = await person();
    await join(guest, host.home);
    const there = await inside(guest, host.home);

    const [left, changed] = await whileOwnersAreHeld(host.home, [
      () => leave(there, host.home),
      () =>
        post("/api/v1/auth/change-password", there, {
          currentPassword: guest.password,
          password: "Another-password-1!",
          passwordConfirmation: "Another-password-1!",
        }),
    ]);

    expect([left!.status, changed!.status]).toEqual([200, 200]);
    expect(await membersOf(host.home)).toEqual([host.id]);
    // The change ends every session from before it, the moved one too.
    expect((await refresh(sessionOf(left!))).status).toBe(401);
  });
});
