import { buildAuthFeature } from "@/features/auth/feature.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import { InviteUserToOrganization } from "@/features/auth/application/use-cases/InviteUserToOrganization.js";
import { RemoveMembership } from "@/features/auth/application/use-cases/RemoveMembership.js";
import type { MembershipRole } from "@/features/auth/domain/entities/Membership.js";
import { MembershipRepositorySequelize } from "@/features/auth/infrastructure/persistence/MembershipRepositorySequelize.js";
import { OrganizationInviteRepositorySequelize } from "@/features/auth/infrastructure/persistence/OrganizationInviteRepositorySequelize.js";
import { OrganizationRepositorySequelize } from "@/features/auth/infrastructure/persistence/OrganizationRepositorySequelize.js";
import { UserRepositorySequelize } from "@/features/auth/infrastructure/persistence/UserRepositorySequelize.js";
import { LinkTokenCrypto } from "@/features/auth/infrastructure/providers/LinkTokenCrypto.js";
import { models } from "@/infrastructure/db/models.js";
import type { MessageIdempotencyPort } from "@/shared/application/ports/MessageIdempotencyPort.js";
import { NoopMessageQueue } from "@/shared/infrastructure/queue/NoopMessageQueue.js";
import { SequelizeTransactionPort } from "@/shared/infrastructure/persistence/SequelizeTransactionPort.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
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
  sessionCookieOf,
} from "../helpers/test-utils.js";

/**
 * ADR-0144 (GHSA-jh7x-6vr9-q3qp). An invite works only while its sender could still send
 * it: a removal, a demotion to member and a new password each end it.
 */

const NEW_PASSWORD = "BrandNewPass123!";
const REFUSED = "Invalid or expired invitation";

class CapturingEmailSender implements EmailSender {
  readonly messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }

  to(email: string): EmailMessage[] {
    return this.messages.filter((message) => message.to === email);
  }

  /** The token in the link of the newest email to `email`. */
  tokenFor(email: string): string {
    const match = this.to(email)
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
  const { id: staffMembershipId } = await models.Membership.create({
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
    staffMembershipId,
    staffToken: switched.body.data.token as string,
  };
};

const sendInvite = (
  organizationId: string,
  token: string,
  email: string,
  role: "admin" | "member" = "admin",
) =>
  api
    .post(`/api/v1/organizations/${organizationId}/invites`)
    .set("Authorization", authHeader(token))
    .send({ email, role })
    .then((res) => res);

/** Sends an invite, and returns the token in its link. */
const invite = async (
  organizationId: string,
  token: string,
  email: string,
): Promise<string> => {
  const res = await sendInvite(organizationId, token, email);
  expect(res.status).toBe(201);
  return sender.tokenFor(email);
};

const accept = (person: Person, token: string) =>
  api
    .post("/api/v1/invites/accept")
    .set("Authorization", authHeader(person.token))
    .send({ token })
    .then((res) => res);

const remove = (membershipId: string, owner: Person) =>
  api
    .delete(`/api/v1/memberships/${membershipId}`)
    .set("Authorization", authHeader(owner.token))
    .then((res) => res);

const changeRole = (membershipId: string, owner: Person, role: string) =>
  api
    .patch(`/api/v1/memberships/${membershipId}`)
    .set("Authorization", authHeader(owner.token))
    .send({ role })
    .then((res) => res);

/** Changes the password, and returns a new token of the session that did it. */
const changePassword = async (person: Person, token: string) => {
  const res = await api
    .post("/api/v1/auth/change-password")
    .set("Authorization", authHeader(token))
    .send({
      currentPassword: person.payload.password,
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    })
    .expect(200);
  const refreshed = await api
    .post("/api/v1/auth/refresh")
    .set("Cookie", sessionCookieOf(res))
    .expect(200);
  return refreshed.body.data.token as string;
};

const resetPassword = async (person: Person) => {
  await api
    .post("/api/v1/auth/forgot-password")
    .send({ email: person.payload.email })
    .expect(200);
  await drainBackgroundTasks();
  await api
    .post("/api/v1/auth/reset-password")
    .send({
      token: sender.tokenFor(person.payload.email),
      password: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    })
    .expect(200);
};

const roleOf = async (person: Person, organizationId: string) =>
  (
    await models.Membership.findOne({
      where: { userId: person.user.id, organizationId },
    })
  )?.role ?? null;

const waitingInvites = (organizationId: string) =>
  models.OrganizationInvite.count({
    where: { organizationId, acceptedAt: null },
  });

describe("an invite ends with its sender's right to invite", () => {
  it("is deleted when its sender is removed", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const link = await invite(
      org.organizationId,
      org.staffToken,
      invitee.payload.email,
    );

    expect((await remove(org.staffMembershipId, org.owner)).status).toBe(200);

    expect(await waitingInvites(org.organizationId)).toBe(0);
    const res = await accept(invitee, link);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(REFUSED);
    expect(await roleOf(invitee, org.organizationId)).toBeNull();
  });

  it("is deleted when its sender becomes a member", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const link = await invite(
      org.organizationId,
      org.staffToken,
      invitee.payload.email,
    );

    const demoted = await changeRole(
      org.staffMembershipId,
      org.owner,
      "member",
    );
    expect(demoted.status).toBe(200);

    expect(await waitingInvites(org.organizationId)).toBe(0);
    expect((await accept(invitee, link)).status).toBe(400);
    expect(await roleOf(invitee, org.organizationId)).toBeNull();
  });

  it("stays when an owner who sent it becomes an admin", async () => {
    const org = await organizationWith("owner");
    const invitee = await createTestUser({}, api);
    const link = await invite(
      org.organizationId,
      org.staffToken,
      invitee.payload.email,
    );

    const demoted = await changeRole(org.staffMembershipId, org.owner, "admin");
    expect(demoted.status).toBe(200);

    expect((await accept(invitee, link)).status).toBe(200);
    expect(await roleOf(invitee, org.organizationId)).toBe("admin");
  });

  it.each(["change", "reset"] as const)(
    "is refused after its sender's password %s, and is left unspent",
    async (how) => {
      const org = await organizationWith("admin");
      const invitee = await createTestUser({}, api);
      const link = await invite(
        org.organizationId,
        org.staffToken,
        invitee.payload.email,
      );

      if (how === "change") await changePassword(org.staff, org.staffToken);
      else await resetPassword(org.staff);

      const res = await accept(invitee, link);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(REFUSED);
      expect(await roleOf(invitee, org.organizationId)).toBeNull();
      expect(await waitingInvites(org.organizationId)).toBe(1);
    },
  );

  it("is refused when no sender is recorded", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const link = await invite(
      org.organizationId,
      org.staffToken,
      invitee.payload.email,
    );
    await models.OrganizationInvite.update(
      { invitedByUserId: null, inviterPasswordVersion: null },
      { where: { organizationId: org.organizationId } },
    );

    expect((await accept(invitee, link)).status).toBe(400);
    expect(await roleOf(invitee, org.organizationId)).toBeNull();
  });
});

describe("removing a person", () => {
  it("deletes the invite that waits for their own address, whoever sent it", async () => {
    const org = await organizationWith("admin");
    const link = await invite(
      org.organizationId,
      org.owner.token,
      org.staff.payload.email,
    );

    expect((await remove(org.staffMembershipId, org.owner)).status).toBe(200);

    expect((await accept(org.staff, link)).status).toBe(400);
    expect(await roleOf(org.staff, org.organizationId)).toBeNull();
  });

  it("leaves other senders' invites, and other organizations' invites, as they were", async () => {
    const org = await organizationWith("admin");
    const byTheOwner = await createTestUser({}, api);
    const elsewhere = await createTestUser({}, api);
    const link = await invite(
      org.organizationId,
      org.owner.token,
      byTheOwner.payload.email,
    );
    // The same person invites into the organization of their own.
    const own = (await models.Membership.findOne({
      where: { userId: org.staff.user.id, role: "owner" },
    }))!.organizationId;
    const ownLink = await invite(own, org.staff.token, elsewhere.payload.email);

    expect((await remove(org.staffMembershipId, org.owner)).status).toBe(200);

    expect((await accept(byTheOwner, link)).status).toBe(200);
    expect((await accept(elsewhere, ownLink)).status).toBe(200);
  });

  it("does not stop a later invite from bringing them back", async () => {
    const org = await organizationWith("admin");
    expect((await remove(org.staffMembershipId, org.owner)).status).toBe(200);

    const link = await invite(
      org.organizationId,
      org.owner.token,
      org.staff.payload.email,
    );

    expect((await accept(org.staff, link)).status).toBe(200);
    expect(await roleOf(org.staff, org.organizationId)).toBe("admin");
  });
});

describe("sending after a new password", () => {
  it("is refused from a session older than it: 401, nothing saved or sent", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    await changePassword(org.staff, org.staffToken);
    const before = sender.to(invitee.payload.email).length;

    const res = await sendInvite(
      org.organizationId,
      org.staffToken,
      invitee.payload.email,
    );

    expect(res.status).toBe(401);
    expect(await waitingInvites(org.organizationId)).toBe(0);
    expect(sender.to(invitee.payload.email)).toHaveLength(before);
  });

  it("works from the session that changed it, and replaces the refused invite", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const refused = await invite(
      org.organizationId,
      org.staffToken,
      invitee.payload.email,
    );
    const token = await changePassword(org.staff, org.staffToken);

    const link = await invite(org.organizationId, token, invitee.payload.email);

    expect((await accept(invitee, refused)).status).toBe(400);
    expect((await accept(invitee, link)).status).toBe(200);
    expect(await roleOf(invitee, org.organizationId)).toBe("admin");
  });
});

describe("a removal that runs at the same moment", () => {
  it("refuses an accept that waited for it", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    const link = await invite(
      org.organizationId,
      org.staffToken,
      invitee.payload.email,
    );
    // Held with the invites deleted, before the membership is and before the commit.
    const gate = createGate();
    class HeldMemberships extends MembershipRepositorySequelize {
      override async delete(
        ...args: Parameters<MembershipRepositorySequelize["delete"]>
      ) {
        await gate.pass();
        return super.delete(...args);
      }
    }
    const removal = new RemoveMembership(
      new HeldMemberships(),
      new OrganizationInviteRepositorySequelize(),
      new UserRepositorySequelize(),
      new OrganizationRepositorySequelize(),
      new SequelizeTransactionPort(),
    ).execute({
      membershipId: org.staffMembershipId,
      organizationId: org.organizationId,
      actorRole: "owner",
      actorUserId: org.owner.user.id,
    });
    await Promise.race([gate.reached, removal]);

    const accepted = accept(invitee, link);
    await Promise.race([untilALockIsWaitedFor(), accepted]);
    gate.open();
    const [, res] = await Promise.all([removal, accepted]);

    expect(res.status).toBe(400);
    expect(await roleOf(invitee, org.organizationId)).toBeNull();
  });

  it("refuses an invite that was saved just after it", async () => {
    const org = await organizationWith("admin");
    const invitee = await createTestUser({}, api);
    // The sender's role was read, and the invite is about to be saved.
    const gate = createGate();
    class HeldInvites extends OrganizationInviteRepositorySequelize {
      override async save(
        ...args: Parameters<OrganizationInviteRepositorySequelize["save"]>
      ) {
        await gate.pass();
        return super.save(...args);
      }
    }
    const sending = new InviteUserToOrganization(
      new HeldInvites(),
      new OrganizationRepositorySequelize(),
      new UserRepositorySequelize(),
      sender,
      new NoopMessageQueue(),
      {} as MessageIdempotencyPort,
      new SequelizeTransactionPort(),
      new LinkTokenCrypto(),
      {
        frontendInviteUrl: "http://localhost:3000/invites/accept",
        buildEmail: (link) => ({ subject: "", text: link, html: link }),
      },
    ).execute({
      organizationId: org.organizationId,
      email: invitee.payload.email,
      role: "admin",
      inviterUserId: org.staff.user.id,
      inviterRole: "admin",
      inviterPasswordVersion: 0,
    });
    await Promise.race([gate.reached, sending]);
    expect((await remove(org.staffMembershipId, org.owner)).status).toBe(200);
    gate.open();
    await sending;
    expect(await waitingInvites(org.organizationId)).toBe(1);

    const res = await accept(invitee, sender.tokenFor(invitee.payload.email));

    expect(res.status).toBe(400);
    expect(await roleOf(invitee, org.organizationId)).toBeNull();
  });
});
