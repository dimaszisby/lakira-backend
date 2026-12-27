import { buildAuthFeature } from "@/features/auth/feature.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import { AcceptInvite } from "@/features/auth/application/use-cases/AcceptInvite.js";
import { CancelInvite } from "@/features/auth/application/use-cases/CancelInvite.js";
import type { MembershipRole } from "@/features/auth/domain/entities/Membership.js";
import { MembershipRepositorySequelize } from "@/features/auth/infrastructure/persistence/MembershipRepositorySequelize.js";
import { OrganizationInviteRepositorySequelize } from "@/features/auth/infrastructure/persistence/OrganizationInviteRepositorySequelize.js";
import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { LinkTokenCrypto } from "@/features/auth/infrastructure/providers/LinkTokenCrypto.js";
import { models, sequelize } from "@/infrastructure/db/models.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import { randomUUID } from "node:crypto";
import { appWith } from "../helpers/app-with.js";
import {
  createGate,
  openEveryGate,
  untilALockIsWaitedFor,
} from "../helpers/gate.js";
import {
  authHeader,
  createTestUser,
  createVerifiedTestUser,
} from "../helpers/test-utils.js";

/**
 * Issue #514, ADR-0152. The people who may invite see which invites wait, and take one
 * back: `GET /organizations/{id}/invites` and `DELETE /invites/{id}`.
 */

const REFUSED = "Invalid or expired invitation";

class CapturingEmailSender implements EmailSender {
  readonly messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }

  /** The token in the link of the newest email to `email`. */
  tokenFor(email: string): string {
    const match = this.messages
      .filter((message) => message.to === email)
      .at(-1)
      ?.html.match(/token=([^"&<\s]+)/);
    if (!match) throw new Error("No email with a link was sent there.");
    return decodeURIComponent(match[1]!);
  }
}

let sender: CapturingEmailSender;
let api: ReturnType<typeof appWith>;

beforeEach(() => {
  sender = new CapturingEmailSender();
  api = appWith({ auth: buildAuthFeature({ emailSender: sender }) });
});
afterEach(openEveryGate);

type Person = Awaited<ReturnType<typeof createVerifiedTestUser>>;

/** An organization with its owner, and a second person in it who holds `role`. */
const organizationWith = async (role: MembershipRole) => {
  const owner = await createVerifiedTestUser({}, api);
  const { organizationId } = (await models.Membership.findOne({
    where: { userId: owner.user.id },
  }))!;
  const staff = await createVerifiedTestUser({}, api);
  await models.Membership.create({
    userId: staff.user.id,
    organizationId,
    role,
    status: "active",
    joinedAt: new Date(),
  });
  const switched = await api
    .post("/api/v1/auth/switch-org")
    .set("Authorization", authHeader(staff.token))
    .set("Cookie", staff.cookie)
    .send({ organizationId })
    .expect(200);
  return {
    organizationId,
    owner,
    staff,
    staffToken: switched.body.data.token as string,
  };
};

const list = (
  organizationId: string,
  token: string,
  query: Record<string, string | number> = {},
) =>
  api
    .get(`/api/v1/organizations/${organizationId}/invites`)
    .query(query)
    .set("Authorization", authHeader(token))
    .then((res) => res);

const cancel = (inviteId: string, token: string) =>
  api
    .delete(`/api/v1/invites/${inviteId}`)
    .set("Authorization", authHeader(token))
    .then((res) => res);

const accept = (person: { token: string }, token: string) =>
  api
    .post("/api/v1/invites/accept")
    .set("Authorization", authHeader(person.token))
    .send({ token })
    .then((res) => res);

/** Sends an invite, and returns its row's id and the token in its link. */
const invite = async (
  organizationId: string,
  token: string,
  email = `invitee-${randomUUID()}@example.com`,
  role: "admin" | "member" = "member",
) => {
  await api
    .post(`/api/v1/organizations/${organizationId}/invites`)
    .set("Authorization", authHeader(token))
    .send({ email, role })
    .expect(201);
  const row = await models.OrganizationInvite.findOne({
    where: { organizationId, email: email.toLowerCase(), acceptedAt: null },
  });
  return { id: row!.id, email, link: sender.tokenFor(email.toLowerCase()) };
};

const exists = async (id: string) =>
  (await models.OrganizationInvite.count({ where: { id } })) === 1;

const isMember = async (person: Person, organizationId: string) =>
  (await models.Membership.count({
    where: { userId: person.user.id, organizationId },
  })) === 1;

const emailsOf = (res: { body: any }): string[] =>
  res.body.data.invites.map((row: { email: string }) => row.email);

describe("GET /api/v1/organizations/:id/invites", () => {
  it("lists what waits, oldest first, with who sent it, and no token or hash", async () => {
    const org = await organizationWith("admin");
    const first = await invite(org.organizationId, org.owner.token);
    const second = await invite(
      org.organizationId,
      org.staffToken,
      undefined,
      "admin",
    );
    const rows = await Promise.all(
      [first, second].map(({ id }) => models.OrganizationInvite.findByPk(id)),
    );

    const res = await list(org.organizationId, org.owner.token);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      invites: [
        {
          inviteId: first.id,
          email: first.email,
          role: "member",
          invitedBy: {
            userId: org.owner.user.id,
            username: org.owner.payload.username,
          },
          createdAt: rows[0]!.createdAt!.toISOString(),
          expiresAt: rows[0]!.expiresAt.toISOString(),
        },
        {
          inviteId: second.id,
          email: second.email,
          role: "admin",
          invitedBy: {
            userId: org.staff.user.id,
            username: org.staff.payload.username,
          },
          createdAt: rows[1]!.createdAt!.toISOString(),
          expiresAt: rows[1]!.expiresAt.toISOString(),
        },
      ],
      nextCursor: null,
    });
    const text = JSON.stringify(res.body);
    for (const [index, { link }] of [first, second].entries()) {
      expect(text).not.toContain(link);
      expect(text).not.toContain(rows[index]!.tokenHash);
    }
  });

  it("shows an admin the invites an owner sent", async () => {
    const org = await organizationWith("admin");
    const { email } = await invite(org.organizationId, org.owner.token);

    const res = await list(org.organizationId, org.staffToken);

    expect(res.status).toBe(200);
    expect(emailsOf(res)).toEqual([email]);
  });

  it("refuses a member, and someone from another organization, with 403", async () => {
    const org = await organizationWith("member");
    const stranger = await createTestUser({}, api);
    await invite(org.organizationId, org.owner.token);

    for (const token of [org.staffToken, stranger.token]) {
      const res = await list(org.organizationId, token);
      expect(res.status).toBe(403);
      expect(res.body.data).toBeUndefined();
    }
  });

  it("leaves out an accepted invite, an expired one, and another organization's", async () => {
    const org = await organizationWith("admin");
    const other = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const waiting = await invite(org.organizationId, org.owner.token);
    const accepted = await invite(
      org.organizationId,
      org.owner.token,
      invitee.payload.email,
    );
    expect((await accept(invitee, accepted.link)).status).toBe(200);
    const expired = await invite(org.organizationId, org.owner.token);
    await models.OrganizationInvite.update(
      { expiresAt: new Date(Date.now() - 1000) },
      { where: { id: expired.id } },
    );
    await invite(other.organizationId, other.owner.token);

    const res = await list(org.organizationId, org.owner.token);

    expect(emailsOf(res)).toEqual([waiting.email]);
  });

  // ADR-0144: these can no longer be accepted, though nothing has deleted them.
  it("leaves out an invite whose sender changed their password, or is not recorded", async () => {
    const org = await organizationWith("admin");
    const waiting = await invite(org.organizationId, org.owner.token);
    await invite(org.organizationId, org.staffToken);
    const unrecorded = await invite(org.organizationId, org.owner.token);
    await models.OrganizationInvite.update(
      { invitedByUserId: null, inviterPasswordVersion: null },
      { where: { id: unrecorded.id } },
    );
    await api
      .post("/api/v1/auth/change-password")
      .set("Authorization", authHeader(org.staffToken))
      .send({
        currentPassword: org.staff.payload.password,
        password: "BrandNewPass123!",
        passwordConfirmation: "BrandNewPass123!",
      })
      .expect(200);

    const res = await list(org.organizationId, org.owner.token);

    expect(emailsOf(res)).toEqual([waiting.email]);
  });

  describe("pages", () => {
    const threeInvites = async () => {
      const org = await organizationWith("admin");
      const invites = [];
      for (let i = 0; i < 3; i += 1) {
        invites.push(await invite(org.organizationId, org.owner.token));
      }
      return { org, ids: invites.map(({ id }) => id) };
    };

    /** Every id read by following `nextCursor`, one invite a page. */
    const walk = async (organizationId: string, token: string) => {
      const seen: string[] = [];
      let after: string | null = null;
      for (let i = 0; i < 6; i += 1) {
        const res = await list(
          organizationId,
          token,
          after ? { limit: 1, after } : { limit: 1 },
        );
        expect(res.status).toBe(200);
        seen.push(...res.body.data.invites.map((row: any) => row.inviteId));
        after = res.body.data.nextCursor;
        if (!after) return seen;
      }
      throw new Error("The pages did not end.");
    };

    it("reads every invite once, one page after another", async () => {
      const { org, ids } = await threeInvites();

      expect(await walk(org.organizationId, org.owner.token)).toEqual(ids);
    });

    // A cursor holds milliseconds and Postgres keeps microseconds; the members list
    // read such a row twice (api-tooling-residuals D-09).
    it("repeats and skips none when the times have microseconds, or are the same", async () => {
      const { org, ids } = await threeInvites();
      await sequelize.query(
        `UPDATE organization_invites SET created_at = '2026-12-27 09:00:00.123456+00'
         WHERE organization_id = :organizationId`,
        { replacements: { organizationId: org.organizationId } },
      );

      const seen = await walk(org.organizationId, org.owner.token);

      expect(seen).toEqual([...ids].sort());
    });

    it("goes on past an invite it leaves out", async () => {
      const { org, ids } = await threeInvites();
      await models.OrganizationInvite.update(
        { invitedByUserId: null },
        { where: { id: ids[1] } },
      );

      expect(await walk(org.organizationId, org.owner.token)).toEqual([
        ids[0],
        ids[2],
      ]);
    });

    it.each([
      ["a cursor it did not issue", { after: "not-a-cursor" }],
      ["an empty cursor", { after: "" }],
      ["a limit over 100", { limit: 101 }],
      ["a limit of 0", { limit: 0 }],
    ])("refuses %s with 400", async (_name, query) => {
      const org = await organizationWith("admin");

      const res = await list(org.organizationId, org.owner.token, query);

      expect(res.status).toBe(400);
    });
  });
});

describe("DELETE /api/v1/invites/:id", () => {
  it("ends the invite: gone from the list, and its link answers as an expired one", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const { id, link } = await invite(
      org.organizationId,
      org.owner.token,
      invitee.payload.email,
    );
    const late = await createTestUser({}, api);
    const expired = await invite(
      org.organizationId,
      org.owner.token,
      late.payload.email,
    );
    await models.OrganizationInvite.update(
      { expiresAt: new Date(Date.now() - 1000) },
      { where: { id: expired.id } },
    );

    const res = await cancel(id, org.owner.token);

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Invitation cancelled");
    expect(emailsOf(await list(org.organizationId, org.owner.token))).toEqual(
      [],
    );
    const refused = await accept(invitee, link);
    const refusedAsExpired = await accept(late, expired.link);
    expect(refused.status).toBe(400);
    expect(refused.body.message).toBe(REFUSED);
    expect(refused.body).toEqual(refusedAsExpired.body);
    expect(await isMember(invitee, org.organizationId)).toBe(false);
  });

  it("lets an admin cancel an invite an owner sent", async () => {
    const org = await organizationWith("admin");
    const { id } = await invite(org.organizationId, org.owner.token);

    expect((await cancel(id, org.staffToken)).status).toBe(200);
    expect(await exists(id)).toBe(false);
  });

  it("refuses a member with 403, and leaves the invite", async () => {
    const org = await organizationWith("member");
    const { id } = await invite(org.organizationId, org.owner.token);

    expect((await cancel(id, org.staffToken)).status).toBe(403);
    expect(await exists(id)).toBe(true);
  });

  it("answers another organization's invite as an unknown one, and leaves it", async () => {
    const org = await organizationWith("admin");
    const other = await organizationWith("admin");
    const theirs = await invite(other.organizationId, other.owner.token);

    const res = await cancel(theirs.id, org.owner.token);
    const unknown = await cancel(randomUUID(), org.owner.token);

    expect(res.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(res.body).toEqual(unknown.body);
    expect(await exists(theirs.id)).toBe(true);
  });

  it("answers 404 the second time, and for an accepted invite, whose person stays", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const twice = await invite(org.organizationId, org.owner.token);
    const accepted = await invite(
      org.organizationId,
      org.owner.token,
      invitee.payload.email,
    );
    expect((await accept(invitee, accepted.link)).status).toBe(200);

    expect((await cancel(twice.id, org.owner.token)).status).toBe(200);
    expect((await cancel(twice.id, org.owner.token)).status).toBe(404);
    expect((await cancel(accepted.id, org.owner.token)).status).toBe(404);
    expect(await isMember(invitee, org.organizationId)).toBe(true);
  });

  it("lets the address be invited again, with a link that works", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const { email } = invitee.payload;
    const first = await invite(org.organizationId, org.owner.token, email);
    await cancel(first.id, org.owner.token);

    const again = await invite(org.organizationId, org.owner.token, email);

    expect((await accept(invitee, again.link)).status).toBe(200);
    expect(await isMember(invitee, org.organizationId)).toBe(true);
  });

  it("refuses an id that is not one with 400, a request without a token with 401, and other methods with 405", async () => {
    const org = await organizationWith("admin");

    expect((await cancel("not-an-id", org.owner.token)).status).toBe(400);
    expect((await api.delete(`/api/v1/invites/${randomUUID()}`)).status).toBe(
      401,
    );
    expect(
      (await api.get(`/api/v1/organizations/${org.organizationId}/invites`))
        .status,
    ).toBe(401);

    const patched = await api.patch(`/api/v1/invites/${randomUUID()}`);
    expect(patched.status).toBe(405);
    expect(patched.headers.allow).toBe("DELETE,OPTIONS");
    // `/accept` is still a path of its own, ahead of `/:id`.
    const wrongMethod = await api.put("/api/v1/invites/accept");
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.allow).toBe("POST,OPTIONS");
  });
});

describe("a cancel and an accept at the same moment", () => {
  const cancelling = (organizationId: string, inviteId: string) =>
    new CancelInvite(new OrganizationInviteRepositorySequelize()).execute({
      inviteId,
      organizationId,
      actorRole: "owner",
    });

  it("lets the accept through when it was first, and the cancel finds nothing", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const { id, link } = await invite(
      org.organizationId,
      org.owner.token,
      invitee.payload.email,
    );
    // Held with the invite spent, before the membership is created and the commit.
    const gate = createGate();
    class HeldMemberships extends MembershipRepositorySequelize {
      override async create(
        ...args: Parameters<MembershipRepositorySequelize["create"]>
      ) {
        await gate.pass();
        return super.create(...args);
      }
    }
    const accepting = new AcceptInvite(
      new OrganizationInviteRepositorySequelize(),
      new HeldMemberships(),
      new UserRepositorySequelize(),
      new SequelizeTransactionPort(),
      new LinkTokenCrypto(),
    ).execute({ rawToken: link, userId: invitee.user.id });
    await Promise.race([gate.reached, accepting]);

    const cancelled = cancelling(org.organizationId, id).then(
      () => "cancelled",
      (error: Error) => error.message,
    );
    await Promise.race([untilALockIsWaitedFor(), cancelled]);
    gate.open();
    await accepting;

    expect(await cancelled).toBe("Invitation not found");
    expect(await isMember(invitee, org.organizationId)).toBe(true);
  });

  it("refuses the accept when the cancel was first", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const { id, link } = await invite(
      org.organizationId,
      org.owner.token,
      invitee.payload.email,
    );
    // The accept has read the invite, and is about to spend it.
    const gate = createGate();
    class HeldInvites extends OrganizationInviteRepositorySequelize {
      override async spend(
        ...args: Parameters<OrganizationInviteRepositorySequelize["spend"]>
      ) {
        await gate.pass();
        return super.spend(...args);
      }
    }
    const accepting = new AcceptInvite(
      new HeldInvites(),
      new MembershipRepositorySequelize(),
      new UserRepositorySequelize(),
      new SequelizeTransactionPort(),
      new LinkTokenCrypto(),
    )
      .execute({ rawToken: link, userId: invitee.user.id })
      .then(
        () => "accepted",
        (error: Error) => error.message,
      );
    await Promise.race([gate.reached, accepting]);

    await cancelling(org.organizationId, id);
    gate.open();

    expect(await accepting).toBe(REFUSED);
    expect(await isMember(invitee, org.organizationId)).toBe(false);
  });
});
