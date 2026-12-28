import { randomUUID } from "node:crypto";
import { QueryTypes, Transaction } from "sequelize";
import { buildAuthFeature } from "@/features/shared/auth/feature.js";
import type { EmailMessage } from "@/features/shared/auth/application/ports/EmailSender.js";
import type { MembershipRole } from "@/features/auth/domain/entities/Membership.js";
import sequelize from "@/config/db.js";
import { models } from "@/infrastructure/db/models.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import { appWith } from "../helpers/app-with.js";
import { authHeader, createTestUser } from "../helpers/test-utils.js";

/**
 * #464, ADR-0154. An organization may have several owners: an owner makes a member one,
 * with their password, and hands the organization over by then stepping down.
 */

const sent: EmailMessage[] = [];
const api = appWith({
  auth: buildAuthFeature({
    emailSender: {
      send: async (message) => {
        sent.push(message);
      },
    },
  }),
});

type Person = Awaited<ReturnType<typeof createTestUser>> & {
  id: string;
  /** The organization they registered with. */
  home: string;
};

const person = async (): Promise<Person> => {
  const created = await createTestUser({}, api);
  const home = await models.Membership.findOne({
    where: { userId: created.user.id },
    rejectOnEmpty: true,
  });
  return {
    ...created,
    id: created.user.id as string,
    home: home.organizationId,
  };
};

/** Adds someone to an organization, and returns their membership's id. */
const join = async (
  who: Person,
  organizationId: string,
  role: MembershipRole = "member",
  status: "active" | "removed" = "active",
): Promise<string> => {
  const row = await models.Membership.create({
    userId: who.id,
    organizationId,
    role,
    status,
    joinedAt: new Date(),
  });
  return row.id;
};

const membershipIn = (who: Person, organizationId: string) =>
  models.Membership.findOne({ where: { userId: who.id, organizationId } });

const ownersOf = async (organizationId: string) =>
  (
    await models.Membership.findAll({
      where: { organizationId, role: "owner" },
    })
  )
    .map((row) => row.userId)
    .sort();

const makeOwner = (
  caller: Person,
  membershipId: string,
  body: object = { currentPassword: caller.payload.password },
) =>
  api
    .post(`/api/v1/memberships/${membershipId}/make-owner`)
    .set("Authorization", authHeader(caller.token))
    .send(body)
    .then((res) => res);

const changeRole = (caller: Person, membershipId: string, role: string) =>
  api
    .patch(`/api/v1/memberships/${membershipId}`)
    .set("Authorization", authHeader(caller.token))
    .send({ role })
    .then((res) => res);

const remove = (caller: Person, membershipId: string) =>
  api
    .delete(`/api/v1/memberships/${membershipId}`)
    .set("Authorization", authHeader(caller.token))
    .then((res) => res);

const signIn = (who: Person) =>
  api
    .post("/api/v1/auth/login")
    .send({ email: who.payload.email, password: who.payload.password });

const organizationsOf = async (token: string) =>
  (
    await api
      .get("/api/v1/organizations")
      .set("Authorization", authHeader(token))
  ).body.data.organizations as {
    organizationId: string;
    name: string;
    slug: string;
    role: string;
  }[];

/** Registration owes emails too: waits for those, and forgets them. */
const forgetEmails = async () => {
  await drainBackgroundTasks();
  sent.length = 0;
};

/** Who got which email, once every one that was owed has gone out. */
const emails = async () => {
  await drainBackgroundTasks();
  return sent.map(({ to, subject }) => [to, subject]);
};

const NEW_OWNER = expect.stringMatching(/^You are now an owner /);
const OWNER_ADDED = expect.stringMatching(/^An owner was added /);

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
 * Sends requests that each need a lock, holds it until all of them wait for it, and
 * returns their answers: so they do meet, whatever the machine's speed. `meanwhile`
 * is what commits before they go on.
 */
const atOnce = async <T>(
  lock: (tx: Transaction) => Promise<unknown>,
  requests: () => Promise<T>[],
  meanwhile?: (tx: Transaction) => Promise<unknown>,
): Promise<T[]> => {
  const sending = await sequelize.transaction(async (tx) => {
    await lock(tx);
    const started = requests();
    await untilWaiting(started.length);
    await meanwhile?.(tx);
    return started;
  });
  return Promise.all(sending);
};

const lockOwnersOf = (organizationId: string) => (tx: Transaction) =>
  models.Membership.findAll({
    where: { organizationId, role: "owner" },
    order: [["id", "ASC"]],
    lock: Transaction.LOCK.UPDATE,
    transaction: tx,
  });

beforeEach(forgetEmails);

describe("handing an organization over", () => {
  it("goes from one owner to another, and leaves the first able to sign in", async () => {
    const first = await person();
    const next = await person();
    const theirs = await join(next, first.home);
    const own = (await membershipIn(first, first.home))!.id;
    await forgetEmails();

    expect((await makeOwner(first, theirs)).status).toBe(200);
    expect(await ownersOf(first.home)).toEqual([first.id, next.id].sort());
    expect(Object.fromEntries(await emails())).toEqual({
      [next.payload.email]: NEW_OWNER,
      [first.payload.email]: OWNER_ADDED,
    });

    expect((await changeRole(first, own, "admin")).status).toBe(200);
    expect(await ownersOf(first.home)).toEqual([next.id]);

    // The new owner acts there once their session is in that organization.
    const switched = await api
      .post("/api/v1/auth/switch-org")
      .set("Authorization", authHeader(next.token))
      .set("Cookie", next.cookie)
      .send({ organizationId: first.home });
    expect(switched.status).toBe(200);
    const inside = { ...next, token: switched.body.data.token as string };
    expect((await remove(inside, own)).status).toBe(200);
    expect(await membershipIn(first, first.home)).toBeNull();

    const back = await signIn(first);
    expect(back.status).toBe(200);
    const [fresh, ...others] = await organizationsOf(back.body.data.token);
    expect(others).toEqual([]);
    expect(fresh).toMatchObject({
      name: first.payload.username,
      role: "owner",
    });
    expect(fresh.organizationId).toEqual(expect.any(String));
    expect(fresh.organizationId).not.toBe(first.home);
  });

  it("tells every other owner of a new one", async () => {
    const first = await person();
    const second = await person();
    const third = await person();
    await join(second, first.home, "owner");
    const theirs = await join(third, first.home, "admin");
    await forgetEmails();

    expect((await makeOwner(first, theirs)).status).toBe(200);

    const told = Object.fromEntries(await emails());
    expect(told).toEqual({
      [first.payload.email]: OWNER_ADDED,
      [second.payload.email]: OWNER_ADDED,
      [third.payload.email]: NEW_OWNER,
    });
  });

  it("does nothing for someone who is an owner already", async () => {
    const first = await person();
    const second = await person();
    const theirs = await join(second, first.home, "owner");
    await forgetEmails();

    expect((await makeOwner(first, theirs)).status).toBe(200);

    expect(await emails()).toEqual([]);
  });
});

describe("who may make an owner", () => {
  it.each([
    ["a wrong password", { currentPassword: "Wrong-password-1!" }],
    ["no password", {}],
  ])("refuses %s, naming the field", async (_case, body) => {
    const first = await person();
    const theirs = await join(await person(), first.home);

    const res = await makeOwner(first, theirs, body);

    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([
      expect.objectContaining({ field: "currentPassword" }),
    ]);
    expect(await ownersOf(first.home)).toEqual([first.id]);
  });

  it.each(["admin", "member"] as const)(
    "refuses the role %s, for themselves and for another",
    async (role) => {
      const first = await person();
      const own = await membershipIn(first, first.home);
      await own!.update({ role });
      const boss = await person();
      await join(boss, first.home, "owner");
      const theirs = await join(await person(), first.home);

      for (const id of [own!.id, theirs]) {
        const res = await makeOwner(first, id);
        expect(res.status).toBe(403);
      }
      expect(await ownersOf(first.home)).toEqual([boss.id]);
    },
  );

  it("answers another organization's member, a removed one and an unknown one alike", async () => {
    const first = await person();
    const elsewhere = await person();
    const outsider = await join(await person(), elsewhere.home);
    const removed = await join(await person(), first.home, "member", "removed");

    for (const id of [outsider, removed, randomUUID()]) {
      const res = await makeOwner(first, id);
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Membership not found");
    }
    expect(await ownersOf(first.home)).toEqual([first.id]);
    expect(await ownersOf(elsewhere.home)).toEqual([elsewhere.id]);
  });
});

describe("requests that meet", () => {
  it("lets nobody make an owner once they are not one themselves", async () => {
    const first = await person();
    const second = await person();
    const friend = await person();
    const own = (await membershipIn(first, first.home))!;
    await join(second, first.home, "owner");
    const theirs = await join(friend, first.home);

    // Demoted while the request waits for the owners' rows, after it was let in as an owner's.
    const [res] = await atOnce(
      lockOwnersOf(first.home),
      () => [makeOwner(first, theirs)],
      (tx) => own.update({ role: "member" }, { transaction: tx }),
    );

    expect(res.status).toBe(403);
    expect(await ownersOf(first.home)).toEqual([second.id]);
  });

  it("sends one set of emails for two promotions of one person", async () => {
    const first = await person();
    const friend = await person();
    const theirs = await join(friend, first.home);
    await forgetEmails();

    const answers = await atOnce(lockOwnersOf(first.home), () => [
      makeOwner(first, theirs),
      makeOwner(first, theirs),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    expect(await emails()).toHaveLength(2);
  });

  it("keeps an owner when the two there are step down", async () => {
    const first = await person();
    const second = await person();
    const own = (await membershipIn(first, first.home))!.id;
    const theirs = await join(second, first.home, "owner");
    const switched = await api
      .post("/api/v1/auth/switch-org")
      .set("Authorization", authHeader(second.token))
      .set("Cookie", second.cookie)
      .send({ organizationId: first.home });
    const inside = { ...second, token: switched.body.data.token as string };

    const answers = await atOnce(lockOwnersOf(first.home), () => [
      changeRole(first, own, "admin"),
      changeRole(inside, theirs, "admin"),
    ]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(await ownersOf(first.home)).toHaveLength(1);
  });

  it("leaves someone removed from two organizations with one of their own", async () => {
    const one = await person();
    const two = await person();
    const removed = await person();
    await (await membershipIn(removed, removed.home))!.destroy();
    const inOne = await join(removed, one.home);
    const inTwo = await join(removed, two.home);

    const answers = await atOnce(
      (tx) =>
        models.User.findByPk(removed.id, {
          lock: Transaction.LOCK.NO_KEY_UPDATE,
          transaction: tx,
        }),
      () => [remove(one, inOne), remove(two, inTwo)],
    );

    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const left = await models.Membership.findAll({
      where: { userId: removed.id },
    });
    expect(left.map(({ role }) => role)).toEqual(["owner"]);
    expect((await signIn(removed)).status).toBe(200);
  });
});

it("makes no organization for someone who still belongs to another", async () => {
  const first = await person();
  const member = await person();
  const theirs = await join(member, first.home);

  expect((await remove(first, theirs)).status).toBe(200);

  const left = await models.Membership.findAll({
    where: { userId: member.id },
  });
  expect(left.map((row) => row.organizationId)).toEqual([member.home]);
});
