import crypto from "node:crypto";
import { QueryTypes } from "sequelize";
import {
  buildUserPayload,
  createTestUser,
  createVerifiedTestUser,
  markEmailVerified,
  authHeader,
} from "../helpers/test-utils.js";
import { appWith } from "../helpers/app-with.js";
import { buildAuthFeature } from "@/features/shared/auth/feature.js";
import type { EmailMessage } from "@/features/shared/auth/application/ports/EmailSender.js";
import { TimeoutEmailSender } from "@/features/shared/auth/infrastructure/providers/TimeoutEmailSender.js";
import { OrganizationInviteRepositorySequelize } from "@/features/shared/auth/infrastructure/persistence/OrganizationInviteRepositorySequelize.js";
import { models, sequelize } from "@/infrastructure/db/models.js";
import { createUserRow } from "../helpers/db-fixtures.js";

// An app of this file's own, rebuilt with a replaced auth feature where a test
// needs one (inject-features-into-routers D-05).
let api = appWith({});

// ---------- helpers ----------

class CapturingEmailSender {
  sent: EmailMessage[] = [];
  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
  lastToken(): string {
    const last = this.sent[this.sent.length - 1];
    const match = last.html.match(/token=([^"&<\s]+)/);
    if (!match) throw new Error("No token found in captured email");
    return decodeURIComponent(match[1]);
  }
  clear() {
    this.sent = [];
  }
}

const emailCapture = new CapturingEmailSender();

const decodeOrgId = (token: string): string => {
  const payload = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString(),
  );
  return payload.organizationId;
};

// ---------- setup ----------

beforeEach(() => {
  api = appWith({ auth: buildAuthFeature({ emailSender: emailCapture }) });
  emailCapture.clear();
});

// ---------- tests ----------

describe("Organization Membership API", () => {
  describe("POST /api/v1/organizations/:id/invites", () => {
    it("creates an invite and returns 201", async () => {
      const { token } = await createVerifiedTestUser();
      const orgId = decodeOrgId(token);

      const res = await api
        .post(`/api/v1/organizations/${orgId}/invites`)
        .set("Authorization", authHeader(token))
        .send({ email: "invitee@example.com", role: "member" });

      expect(res.status).toBe(201);
      expect(res.body.message).toBe("Invitation sent successfully");
      expect(emailCapture.sent).toHaveLength(1);
      expect(emailCapture.sent[0].to).toBe("invitee@example.com");
    });

    // #311 (audit 2026-11-14, Y11; ADR-0101): an invite emails an address the
    // caller names, so it needs a verified address. Refused before the body is
    // read: no invite is saved and nothing is sent.
    it("refuses an unverified inviter with 403, then invites once verified", async () => {
      const { token, user } = await createTestUser();
      const orgId = decodeOrgId(token);
      const send = () =>
        api
          .post(`/api/v1/organizations/${orgId}/invites`)
          .set("Authorization", authHeader(token))
          .send({ email: "unverified-invitee@example.com", role: "member" });

      const refused = await send();
      expect(refused.status).toBe(403);
      expect(refused.body).toEqual({
        status: "fail",
        message: "Email address is not verified",
      });
      expect(emailCapture.sent).toHaveLength(0);
      expect(
        await models.OrganizationInvite.count({
          where: { organizationId: orgId },
        }),
      ).toBe(0);

      await markEmailVerified(user.id);
      const accepted = await send();
      expect(accepted.status).toBe(201);
      expect(emailCapture.sent).toHaveLength(1);
      // The organization is named after the inviter's username: none of the
      // email carries it.
      const [sent] = emailCapture.sent;
      for (const part of [sent.subject, sent.text, sent.html]) {
        expect(part).not.toContain(user.username);
      }
    });

    // Issue #249, ADR-0093: re-inviting replaces a pending invite (the frontend's
    // O-14). A new token, a new expiry, the email sent again; the earlier link stops
    // working and the newer role wins.
    describe("re-inviting an address with a pending invite", () => {
      const inviteAs = (
        token: string,
        orgId: string,
        email: string,
        role: string,
      ) =>
        api
          .post(`/api/v1/organizations/${orgId}/invites`)
          .set("Authorization", authHeader(token))
          .send({ email, role });

      it("replaces it: 201, one invite with the newer role, and only the new link accepts", async () => {
        const owner = await createVerifiedTestUser();
        const orgId = decodeOrgId(owner.token);
        const invitee = buildUserPayload();

        expect(
          (await inviteAs(owner.token, orgId, invitee.email, "member")).status,
        ).toBe(201);
        const firstToken = emailCapture.lastToken();
        const first = await models.OrganizationInvite.findOne({
          where: { organizationId: orgId },
        });

        const res = await inviteAs(owner.token, orgId, invitee.email, "admin");

        expect(res.status).toBe(201);
        expect(emailCapture.sent).toHaveLength(2);
        const rows = await models.OrganizationInvite.findAll({
          where: { organizationId: orgId },
        });
        expect(rows).toHaveLength(1);
        expect(rows[0].role).toBe("admin");
        expect(rows[0].expiresAt.getTime()).toBeGreaterThanOrEqual(
          first!.expiresAt.getTime(),
        );

        const user = await createTestUser({
          email: invitee.email,
          username: invitee.username,
        });
        const accept = (rawToken: string) =>
          api
            .post("/api/v1/invites/accept")
            .set("Authorization", authHeader(user.token))
            .send({ token: rawToken });

        expect((await accept(firstToken)).status).toBe(400);
        expect((await accept(emailCapture.lastToken())).status).toBe(200);
        const members = await api
          .get(`/api/v1/organizations/${orgId}/members`)
          .set("Authorization", authHeader(owner.token));
        expect(
          members.body.data.members.find(
            (m: { email: string }) => m.email === invitee.email,
          ).role,
        ).toBe("admin");
      });

      // ADR-0134: the replacement is saved, then sent. A send that fails leaves it, and
      // the earlier link has stopped working; the inviter's retry sends one that works.
      it("replaces the earlier invite even when the new send fails, and a retry sends its link", async () => {
        const owner = await createVerifiedTestUser();
        const orgId = decodeOrgId(owner.token);
        const invitee = buildUserPayload();
        expect(
          (await inviteAs(owner.token, orgId, invitee.email, "member")).status,
        ).toBe(201);
        const firstToken = emailCapture.lastToken();
        let failing = true;
        api = appWith({
          auth: buildAuthFeature({
            emailSender: {
              send: async (message) => {
                if (failing) throw new Error("injected send failure");
                await emailCapture.send(message);
              },
            },
          }),
        });

        expect(
          (await inviteAs(owner.token, orgId, invitee.email, "admin")).status,
        ).toBe(500);

        const rows = await models.OrganizationInvite.findAll({
          where: { organizationId: orgId },
        });
        expect(rows.map((row) => row.role)).toEqual(["admin"]);
        const user = await createTestUser({
          email: invitee.email,
          username: invitee.username,
        });
        const accept = (rawToken: string) =>
          api
            .post("/api/v1/invites/accept")
            .set("Authorization", authHeader(user.token))
            .send({ token: rawToken });
        expect((await accept(firstToken)).status).toBe(400);

        failing = false;
        expect(
          (await inviteAs(owner.token, orgId, invitee.email, "admin")).status,
        ).toBe(201);
        expect((await accept(emailCapture.lastToken())).status).toBe(200);
      });
    });

    // durable-invite-email AC-5: a failed send leaves nothing that answers the retry with
    // a 409. The invite it saved stays (ADR-0134), and the retry replaces it.
    it("keeps the invite when the send fails, and a retry replaces it", async () => {
      const { token } = await createVerifiedTestUser();
      const orgId = decodeOrgId(token);
      const email = buildUserPayload().email;
      let calls = 0;
      api = appWith({
        auth: buildAuthFeature({
          emailSender: {
            send: async (message) => {
              calls++;
              if (calls === 1) throw new Error("injected send failure");
              await emailCapture.send(message);
            },
          },
        }),
      });
      const send = () =>
        api
          .post(`/api/v1/organizations/${orgId}/invites`)
          .set("Authorization", authHeader(token))
          .send({ email, role: "member" });

      const invites = async () =>
        (
          await models.OrganizationInvite.findAll({
            where: { organizationId: orgId },
          })
        ).map((row) => row.id);

      expect((await send()).status).toBe(500);
      const kept = await invites();
      expect(kept).toHaveLength(1);

      expect((await send()).status).toBe(201);
      expect(emailCapture.sent).toHaveLength(1);
      const replaced = await invites();
      expect(replaced).toHaveLength(1);
      expect(replaced).not.toEqual(kept);
    });

    // #392 Q63: the send is given up at its bound, and the provider delivers it anyway.
    it("accepts a link delivered after its send was given up", async () => {
      const { token } = await createVerifiedTestUser();
      const orgId = decodeOrgId(token);
      const invitee = buildUserPayload();
      let deliver!: () => void;
      const provider = new Promise<void>((resolve) => (deliver = resolve));
      let delivered!: Promise<void>;
      api = appWith({
        auth: buildAuthFeature({
          emailSender: new TimeoutEmailSender(
            {
              send: (message) =>
                (delivered = provider.then(() => emailCapture.send(message))),
            },
            20,
          ),
        }),
      });

      const res = await api
        .post(`/api/v1/organizations/${orgId}/invites`)
        .set("Authorization", authHeader(token))
        .send({ email: invitee.email, role: "member" });
      expect(res.status).toBe(500);
      deliver();
      await delivered;

      const user = await createTestUser({
        email: invitee.email,
        username: invitee.username,
      });
      const accept = await api
        .post("/api/v1/invites/accept")
        .set("Authorization", authHeader(user.token))
        .send({ token: emailCapture.lastToken() });
      expect(accept.status).toBe(200);
    });

    it("returns 401 without auth", async () => {
      const res = await api
        .post(
          "/api/v1/organizations/00000000-0000-4000-8000-000000000001/invites",
        )
        .send({ email: "a@b.com", role: "member" });

      expect(res.status).toBe(401);
    });

    // Kit pending-invite-uniqueness (register row B-24). The pending check is
    // backed by a partial unique index on (organization_id, lower(email)) for
    // unaccepted invites, D-01.
    describe("one pending invite per organization and email", () => {
      const invite = (token: string, orgId: string, email: string) =>
        api
          .post(`/api/v1/organizations/${orgId}/invites`)
          .set("Authorization", authHeader(token))
          .send({ email, role: "member" });

      const invitesFor = (organizationId: string) =>
        models.OrganizationInvite.findAll({ where: { organizationId } });

      // Since #249 a re-invite replaces, so a race ends one of two ways: the second
      // loses at the index (409), or it replaces the first once committed (201).
      // Either way one invite remains.
      it("AC-1: two concurrent invites leave one invite", async () => {
        const { token } = await createVerifiedTestUser();
        const orgId = decodeOrgId(token);
        const email = buildUserPayload().email;

        const statuses = (
          await Promise.all([
            invite(token, orgId, email),
            invite(token, orgId, email),
          ])
        )
          .map((res) => res.status)
          .sort();

        expect(statuses[0]).toBe(201);
        expect([201, 409]).toContain(statuses[1]);
        expect(await invitesFor(orgId)).toHaveLength(1);
        // Saved, then sent (ADR-0134): the one refused with 409 emails nothing.
        expect(emailCapture.sent).toHaveLength(
          statuses.filter((status) => status === 201).length,
        );
      });

      it("AC-1: a save that skips the check is refused with the same 409", async () => {
        const { token, user } = await createTestUser();
        const orgId = decodeOrgId(token);
        const repo = new OrganizationInviteRepositorySequelize();
        const row = (tokenHash: string) => ({
          organizationId: orgId,
          email: "race@example.com",
          role: "member" as const,
          tokenHash,
          expiresAt: new Date(Date.now() + 60_000),
          invitedByUserId: user.id as string,
          inviterPasswordVersion: 0,
        });

        await repo.save(row("a".repeat(64)));

        // A ConflictError since #375 Z42, which the error handler answers 409.
        await expect(repo.save(row("b".repeat(64)))).rejects.toMatchObject({
          kind: "conflict",
          message: "An invitation is already pending for this email",
        });
      });

      // #319 Y66: the job sends a link only for a token it stored.
      it("stores a new token only on a pending invite, and says whether it did", async () => {
        const { token, user } = await createTestUser();
        const orgId = decodeOrgId(token);
        const repo = new OrganizationInviteRepositorySequelize();
        const saved = await repo.save({
          organizationId: orgId,
          email: "rotate@example.com",
          role: "member" as const,
          tokenHash: "a".repeat(64),
          expiresAt: new Date(Date.now() + 60_000),
          invitedByUserId: user.id as string,
          inviterPasswordVersion: 0,
        });

        await expect(
          repo.replaceTokenHash(saved.id, "b".repeat(64)),
        ).resolves.toBe(true);
        expect(
          (await models.OrganizationInvite.findByPk(saved.id))?.tokenHash,
        ).toBe("b".repeat(64));

        await models.OrganizationInvite.update(
          { acceptedAt: new Date() },
          { where: { id: saved.id } },
        );
        await expect(
          repo.replaceTokenHash(saved.id, "c".repeat(64)),
        ).resolves.toBe(false);

        await models.OrganizationInvite.destroy({ where: { id: saved.id } });
        await expect(
          repo.replaceTokenHash(saved.id, "d".repeat(64)),
        ).resolves.toBe(false);
      });

      it("AC-2: re-inviting after expiry succeeds and removes the expired invite", async () => {
        const { token } = await createVerifiedTestUser();
        const orgId = decodeOrgId(token);
        const email = buildUserPayload().email;

        expect((await invite(token, orgId, email)).status).toBe(201);
        await models.OrganizationInvite.update(
          { expiresAt: new Date(Date.now() - 60_000) },
          { where: { organizationId: orgId } },
        );

        expect((await invite(token, orgId, email)).status).toBe(201);
        const rows = await invitesFor(orgId);
        expect(rows).toHaveLength(1);
        expect(rows[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
      });

      it("AC-3: an accepted invite does not block a new one", async () => {
        const { token } = await createVerifiedTestUser();
        const orgId = decodeOrgId(token);
        const email = buildUserPayload().email;

        expect((await invite(token, orgId, email)).status).toBe(201);
        await models.OrganizationInvite.update(
          { acceptedAt: new Date() },
          { where: { organizationId: orgId } },
        );

        expect((await invite(token, orgId, email)).status).toBe(201);
        expect(await invitesFor(orgId)).toHaveLength(2);
      });

      // Since #249 it is replaced, matched as the index matches.
      it("AC-5: an invite stored in another case is replaced", async () => {
        const { token } = await createVerifiedTestUser();
        const orgId = decodeOrgId(token);
        await models.OrganizationInvite.create({
          organizationId: orgId,
          email: "Mixed.Case@Example.com",
          role: "member",
          tokenHash: "c".repeat(64),
          expiresAt: new Date(Date.now() + 60_000),
        });

        const res = await invite(token, orgId, "mixed.case@example.com");

        expect(res.status).toBe(201);
        const rows = await invitesFor(orgId);
        expect(rows.map((row) => row.email)).toEqual([
          "mixed.case@example.com",
        ]);
      });
    });
  });

  describe("POST /api/v1/invites/accept", () => {
    it("full flow: invite → accept → membership created", async () => {
      const owner = await createVerifiedTestUser();
      const ownerOrgId = decodeOrgId(owner.token);

      const inviteePayload = buildUserPayload();

      await api
        .post(`/api/v1/organizations/${ownerOrgId}/invites`)
        .set("Authorization", authHeader(owner.token))
        .send({ email: inviteePayload.email, role: "member" });

      const rawToken = emailCapture.lastToken();

      const invitee = await createTestUser({
        email: inviteePayload.email,
        username: inviteePayload.username,
      });

      const acceptRes = await api
        .post("/api/v1/invites/accept")
        .set("Authorization", authHeader(invitee.token))
        .send({ token: rawToken });

      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.message).toBe("Invitation accepted");

      const membersRes = await api
        .get(`/api/v1/organizations/${ownerOrgId}/members`)
        .set("Authorization", authHeader(owner.token));

      expect(membersRes.status).toBe(200);
      const members = membersRes.body.data.members;
      expect(members).toHaveLength(2);

      const inviteeMember = members.find(
        (m: any) => m.email === inviteePayload.email,
      );
      expect(inviteeMember).toBeDefined();
      expect(inviteeMember.role).toBe("member");
    });

    // #373 Z2: the invite is spent by one conditional update, in the
    // transaction that creates the membership.
    describe("an accept racing a re-invite or another accept", () => {
      const invitedUser = async (role: string) => {
        const owner = await createVerifiedTestUser();
        const orgId = decodeOrgId(owner.token);
        const payload = buildUserPayload();
        const invited = await api
          .post(`/api/v1/organizations/${orgId}/invites`)
          .set("Authorization", authHeader(owner.token))
          .send({ email: payload.email, role });
        expect(invited.status).toBe(201);
        const rawToken = emailCapture.lastToken();
        const user = await createTestUser({
          email: payload.email,
          username: payload.username,
        });
        const row = await models.User.findOne({
          where: { email: payload.email },
        });
        const accept = (token: string) =>
          api
            .post("/api/v1/invites/accept")
            .set("Authorization", authHeader(user.token))
            .send({ token });
        const memberships = () =>
          models.Membership.findAll({
            where: { organizationId: orgId, userId: row!.id },
          });
        return {
          orgId,
          ownerId: owner.user.id as string,
          email: payload.email,
          rawToken,
          accept,
          memberships,
        };
      };

      // Waits until some statement waits on a row lock: the accept's spend,
      // blocked behind the open transaction. There is no event to await.
      const untilALockWait = async () => {
        for (let attempt = 0; attempt < 400; attempt += 1) {
          const [{ waiting }] = await sequelize.query<{ waiting: number }>(
            "SELECT count(*)::int AS waiting FROM pg_stat_activity " +
              "WHERE datname = current_database() AND wait_event_type = 'Lock'",
            { type: QueryTypes.SELECT },
          );
          if (waiting > 0) return;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error("the accept never waited on the invite's lock");
      };

      it("refuses an accept whose invite a re-invite deleted while it ran", async () => {
        const { orgId, ownerId, email, rawToken, accept, memberships } =
          await invitedUser("admin");
        const repo = new OrganizationInviteRepositorySequelize();
        const replacementRaw = crypto.randomBytes(32).toString("base64url");

        // The re-invite, held open: the earlier invite deleted, a lower role saved.
        const reinvite = await sequelize.transaction();
        let accepted: Promise<{ status: number }>;
        try {
          await repo.deletePendingByEmailAndOrg(email, orgId, reinvite);
          await repo.save(
            {
              organizationId: orgId,
              email,
              role: "member",
              tokenHash: crypto
                .createHash("sha256")
                .update(replacementRaw)
                .digest("hex"),
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
              invitedByUserId: ownerId,
              inviterPasswordVersion: 0,
            },
            reinvite,
          );
          accepted = accept(rawToken).then((res) => res);
          await untilALockWait();
          await reinvite.commit();
        } catch (error) {
          await reinvite.rollback();
          throw error;
        }

        expect((await accepted).status).toBe(400);
        expect(await memberships()).toHaveLength(0);

        expect((await accept(replacementRaw)).status).toBe(200);
        expect((await memberships()).map((m) => m.role)).toEqual(["member"]);
      });

      it("spend accepts a pending invite once, and never an expired one", async () => {
        const { orgId } = await invitedUser("member");
        const repo = new OrganizationInviteRepositorySequelize();
        const invite = await models.OrganizationInvite.findOne({
          where: { organizationId: orgId },
        });
        const now = new Date();

        await models.OrganizationInvite.update(
          { expiresAt: new Date(now.getTime() - 1000) },
          { where: { id: invite!.id } },
        );
        await expect(
          repo.spend(invite!.id, invite!.tokenHash, now),
        ).resolves.toBe(false);

        await models.OrganizationInvite.update(
          { expiresAt: new Date(now.getTime() + 60 * 1000) },
          { where: { id: invite!.id } },
        );
        await expect(
          repo.spend(invite!.id, invite!.tokenHash, now),
        ).resolves.toBe(true);
        await expect(
          repo.spend(invite!.id, invite!.tokenHash, now),
        ).resolves.toBe(false);
      });

      it("creates one membership when two accepts race with one invite", async () => {
        const { rawToken, accept, memberships } = await invitedUser("member");

        const [first, second] = await Promise.all([
          accept(rawToken),
          accept(rawToken),
        ]);

        expect([first.status, second.status].sort()).toEqual([200, 400]);
        expect(await memberships()).toHaveLength(1);
      });
    });

    it("returns 400 for invalid token (anti-enumeration)", async () => {
      const { token } = await createTestUser();

      const res = await api
        .post("/api/v1/invites/accept")
        .set("Authorization", authHeader(token))
        .send({ token: "bogus-token-value" });

      expect(res.status).toBe(400);
    });
  });

  describe("GET /api/v1/organizations/:id/members", () => {
    it("lists members of the organization", async () => {
      const { token } = await createTestUser();
      const orgId = decodeOrgId(token);

      const res = await api
        .get(`/api/v1/organizations/${orgId}/members`)
        .set("Authorization", authHeader(token));

      expect(res.status).toBe(200);
      expect(res.body.data.members).toHaveLength(1);
      expect(res.body.data.members[0]).toMatchObject({
        role: "owner",
        status: "active",
      });
    });

    // #315 (ADR-0104): a cursor the API did not issue stays a 400, on both lists, though
    // the spec now admits any non-empty base64url value; the contract hook sends none.
    it("refuses a cursor it did not issue, empty or not, on both lists", async () => {
      const { token } = await createTestUser();
      const orgId = decodeOrgId(token);
      // "ABC" in base64url, which decodes to no cursor.
      for (const after of ["", "QUJD"]) {
        for (const path of [
          "/api/v1/organizations",
          `/api/v1/organizations/${orgId}/members`,
        ]) {
          const res = await api
            .get(path)
            .query({ after })
            .set("Authorization", authHeader(token));
          expect({ path, after, status: res.status }).toEqual({
            path,
            after,
            status: 400,
          });
          expect(res.body.errors).toEqual([
            { field: "after", message: "Invalid cursor" },
          ]);
        }
      }
    });
  });

  describe("PATCH /api/v1/memberships/:id", () => {
    it("changes a member role", async () => {
      const owner = await createVerifiedTestUser();
      const ownerOrgId = decodeOrgId(owner.token);
      const inviteePayload = buildUserPayload();

      await api
        .post(`/api/v1/organizations/${ownerOrgId}/invites`)
        .set("Authorization", authHeader(owner.token))
        .send({ email: inviteePayload.email, role: "member" });

      const rawToken = emailCapture.lastToken();
      const invitee = await createTestUser({
        email: inviteePayload.email,
        username: inviteePayload.username,
      });

      await api
        .post("/api/v1/invites/accept")
        .set("Authorization", authHeader(invitee.token))
        .send({ token: rawToken });

      const membersRes = await api
        .get(`/api/v1/organizations/${ownerOrgId}/members`)
        .set("Authorization", authHeader(owner.token));

      const inviteeMember = membersRes.body.data.members.find(
        (m: any) => m.email === inviteePayload.email,
      );

      const patchRes = await api
        .patch(`/api/v1/memberships/${inviteeMember.membershipId}`)
        .set("Authorization", authHeader(owner.token))
        .send({ role: "admin" });

      expect(patchRes.status).toBe(200);
      expect(patchRes.body.message).toBe("Member role updated successfully");

      const updatedMembers = await api
        .get(`/api/v1/organizations/${ownerOrgId}/members`)
        .set("Authorization", authHeader(owner.token));

      const updated = updatedMembers.body.data.members.find(
        (m: any) => m.email === inviteePayload.email,
      );
      expect(updated.role).toBe("admin");
    });
  });

  describe("DELETE /api/v1/memberships/:id", () => {
    it("removes a member from the organization", async () => {
      const owner = await createVerifiedTestUser();
      const ownerOrgId = decodeOrgId(owner.token);
      const inviteePayload = buildUserPayload();

      await api
        .post(`/api/v1/organizations/${ownerOrgId}/invites`)
        .set("Authorization", authHeader(owner.token))
        .send({ email: inviteePayload.email, role: "member" });

      const rawToken = emailCapture.lastToken();
      const invitee = await createTestUser({
        email: inviteePayload.email,
        username: inviteePayload.username,
      });

      await api
        .post("/api/v1/invites/accept")
        .set("Authorization", authHeader(invitee.token))
        .send({ token: rawToken });

      const membersRes = await api
        .get(`/api/v1/organizations/${ownerOrgId}/members`)
        .set("Authorization", authHeader(owner.token));

      const inviteeMember = membersRes.body.data.members.find(
        (m: any) => m.email === inviteePayload.email,
      );

      const deleteRes = await api
        .delete(`/api/v1/memberships/${inviteeMember.membershipId}`)
        .set("Authorization", authHeader(owner.token));

      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body.message).toBe("Member removed successfully");

      const afterDelete = await api
        .get(`/api/v1/organizations/${ownerOrgId}/members`)
        .set("Authorization", authHeader(owner.token));

      expect(afterDelete.body.data.members).toHaveLength(1);
    });

    it("returns 404 when user tries to remove a member from a different org", async () => {
      const owner = await createVerifiedTestUser();
      const ownerOrgId = decodeOrgId(owner.token);
      const inviteePayload = buildUserPayload();

      await api
        .post(`/api/v1/organizations/${ownerOrgId}/invites`)
        .set("Authorization", authHeader(owner.token))
        .send({ email: inviteePayload.email, role: "member" });

      const rawToken = emailCapture.lastToken();
      const invitee = await createTestUser({
        email: inviteePayload.email,
        username: inviteePayload.username,
      });

      await api
        .post("/api/v1/invites/accept")
        .set("Authorization", authHeader(invitee.token))
        .send({ token: rawToken });

      const membersRes = await api
        .get(`/api/v1/organizations/${ownerOrgId}/members`)
        .set("Authorization", authHeader(owner.token));

      const ownerMember = membersRes.body.data.members.find(
        (m: any) => m.role === "owner",
      );

      const deleteRes = await api
        .delete(`/api/v1/memberships/${ownerMember.membershipId}`)
        .set("Authorization", authHeader(invitee.token));

      expect(deleteRes.status).toBe(404);
    });
  });

  describe("GET /api/v1/organizations", () => {
    // The owner invites a fresh user, who registers and accepts: the invitee
    // then belongs to their own personal organization and to the owner's.
    const joinOwnerOrg = async () => {
      const owner = await createVerifiedTestUser();
      const ownerOrgId = decodeOrgId(owner.token);
      const inviteePayload = buildUserPayload();

      await api
        .post(`/api/v1/organizations/${ownerOrgId}/invites`)
        .set("Authorization", authHeader(owner.token))
        .send({ email: inviteePayload.email, role: "member" });
      const rawToken = emailCapture.lastToken();

      const invitee = await createTestUser({
        email: inviteePayload.email,
        username: inviteePayload.username,
      });
      const acceptRes = await api
        .post("/api/v1/invites/accept")
        .set("Authorization", authHeader(invitee.token))
        .send({ token: rawToken });
      expect(acceptRes.status).toBe(200);

      return { owner, ownerOrgId, invitee, inviteePayload };
    };

    const listOrgs = (token: string) =>
      api.get("/api/v1/organizations").set("Authorization", authHeader(token));

    it("lists the single personal organization of a new user", async () => {
      const { token } = await createTestUser();

      const res = await listOrgs(token);

      expect(res.status).toBe(200);
      expect(res.body.data.organizations).toEqual([
        expect.objectContaining({
          organizationId: decodeOrgId(token),
          role: "owner",
          isCurrent: true,
        }),
      ]);
    });

    it("lists both organizations after an accepted invite", async () => {
      const { ownerOrgId, invitee } = await joinOwnerOrg();
      const inviteeOrgId = decodeOrgId(invitee.token);

      const res = await listOrgs(invitee.token);

      expect(res.status).toBe(200);
      const orgs = res.body.data.organizations;
      expect(orgs).toHaveLength(2);
      expect(orgs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            organizationId: inviteeOrgId,
            role: "owner",
            isCurrent: true,
          }),
          expect.objectContaining({
            organizationId: ownerOrgId,
            role: "member",
            isCurrent: false,
          }),
        ]),
      );
    });

    it("moves isCurrent after switching organization", async () => {
      const { ownerOrgId, invitee } = await joinOwnerOrg();

      const switchRes = await api
        .post("/api/v1/auth/switch-org")
        .set("Authorization", authHeader(invitee.token))
        .set("Cookie", invitee.cookie)
        .send({ organizationId: ownerOrgId });
      expect(switchRes.status).toBe(200);
      const switchedToken = switchRes.body.data.token;

      const res = await listOrgs(switchedToken);

      expect(res.status).toBe(200);
      const current = res.body.data.organizations.filter(
        (o: any) => o.isCurrent,
      );
      expect(current).toHaveLength(1);
      expect(current[0].organizationId).toBe(ownerOrgId);
    });

    it("stops listing an organization the user was removed from", async () => {
      const { owner, ownerOrgId, invitee, inviteePayload } =
        await joinOwnerOrg();

      const membersRes = await api
        .get(`/api/v1/organizations/${ownerOrgId}/members`)
        .set("Authorization", authHeader(owner.token));
      const inviteeMember = membersRes.body.data.members.find(
        (m: any) => m.email === inviteePayload.email,
      );
      const deleteRes = await api
        .delete(`/api/v1/memberships/${inviteeMember.membershipId}`)
        .set("Authorization", authHeader(owner.token));
      expect(deleteRes.status).toBe(200);

      const res = await listOrgs(invitee.token);

      expect(res.status).toBe(200);
      expect(
        res.body.data.organizations.map((o: any) => o.organizationId),
      ).toEqual([decodeOrgId(invitee.token)]);
    });

    it("returns 401 without auth", async () => {
      const res = await api.get("/api/v1/organizations");

      expect(res.status).toBe(401);
    });

    it("returns 405 for other methods", async () => {
      const { token } = await createTestUser();

      const res = await api
        .post("/api/v1/organizations")
        .set("Authorization", authHeader(token))
        .send({});

      expect(res.status).toBe(405);
    });
  });

  // Kit api-tooling-residuals, D-09 (audit X27). Both lists loaded every membership.
  // Rows are added with explicit joinedAt values after the owner's, so the order
  // the pages follow is the one the test names (ADR-0052).
  describe("pages", () => {
    const later = (minutes: number) =>
      new Date(Date.now() + minutes * 60 * 1000);

    const ownerWithTwoMembers = async () => {
      const owner = await createTestUser();
      const orgId = decodeOrgId(owner.token);
      const members = [];
      for (const minutes of [1, 2]) {
        const user = await createUserRow();
        await models.Membership.create({
          userId: user.id,
          organizationId: orgId,
          role: "member",
          status: "active",
          joinedAt: later(minutes),
        });
        members.push(user.id);
      }
      return { owner, orgId, members };
    };

    const userInThreeOrgs = async () => {
      const user = await createTestUser();
      const userId = (
        await api
          .get("/api/v1/auth/profile")
          .set("Authorization", authHeader(user.token))
      ).body.data.id as string;
      const orgIds = [decodeOrgId(user.token)];
      for (const minutes of [1, 2]) {
        const org = await models.Organization.create({
          name: `Org ${minutes}`,
          slug: `org-${minutes}-${userId.slice(0, 8)}`,
        });
        await models.Membership.create({
          userId,
          organizationId: org.id,
          role: "member",
          status: "active",
          joinedAt: later(minutes),
        });
        orgIds.push(org.id);
      }
      return { user, orgIds };
    };

    it("pages an organization's members by cursor", async () => {
      const { owner, orgId, members } = await ownerWithTwoMembers();
      const page = (query: Record<string, string | number>) =>
        api
          .get(`/api/v1/organizations/${orgId}/members`)
          .query(query)
          .set("Authorization", authHeader(owner.token));

      const whole = await page({});
      expect(whole.status).toBe(200);
      expect(whole.body.data.members).toHaveLength(3);
      expect(whole.body.data.nextCursor).toBeNull();

      const first = await page({ limit: 2 });
      expect(first.status).toBe(200);
      expect(first.body.data.members.map((m: any) => m.role)).toEqual([
        "owner",
        "member",
      ]);
      expect(first.body.data.members[1].userId).toBe(members[0]);
      expect(typeof first.body.data.nextCursor).toBe("string");

      const second = await page({
        limit: 2,
        after: first.body.data.nextCursor,
      });
      expect(second.status).toBe(200);
      expect(second.body.data.members.map((m: any) => m.userId)).toEqual([
        members[1],
      ]);
      expect(second.body.data.nextCursor).toBeNull();
    });

    it("pages a user's organizations by cursor", async () => {
      const { user, orgIds } = await userInThreeOrgs();
      const page = (query: Record<string, string | number>) =>
        api
          .get("/api/v1/organizations")
          .query(query)
          .set("Authorization", authHeader(user.token));

      const whole = await page({});
      expect(whole.status).toBe(200);
      expect(
        whole.body.data.organizations.map((o: any) => o.organizationId),
      ).toEqual(orgIds);
      expect(whole.body.data.nextCursor).toBeNull();

      const first = await page({ limit: 2 });
      expect(
        first.body.data.organizations.map((o: any) => o.organizationId),
      ).toEqual(orgIds.slice(0, 2));
      const second = await page({
        limit: 2,
        after: first.body.data.nextCursor,
      });
      expect(
        second.body.data.organizations.map((o: any) => o.organizationId),
      ).toEqual(orgIds.slice(2));
      expect(second.body.data.nextCursor).toBeNull();
    });

    // Postgres keeps microseconds and a cursor holds a JS Date, which keeps
    // milliseconds. The backfill migration wrote joined_at with NOW(), so a
    // membership whose time has microseconds sorted after its own cursor and came
    // back on the next page.
    it("does not repeat a membership whose joined_at has microseconds", async () => {
      const { owner, orgId } = await ownerWithTwoMembers();
      await sequelize.query(
        `UPDATE memberships SET joined_at = joined_at + interval '123 microseconds'
         WHERE organization_id = :orgId`,
        { replacements: { orgId } },
      );
      const page = (query: Record<string, string | number>) =>
        api
          .get(`/api/v1/organizations/${orgId}/members`)
          .query(query)
          .set("Authorization", authHeader(owner.token));

      const seen: string[] = [];
      let after: string | null = null;
      for (let i = 0; i < 4; i += 1) {
        const res = await page(after ? { limit: 1, after } : { limit: 1 });
        expect(res.status).toBe(200);
        seen.push(...res.body.data.members.map((m: any) => m.membershipId));
        after = res.body.data.nextCursor;
        if (!after) break;
      }

      expect(seen).toHaveLength(3);
      expect(new Set(seen).size).toBe(3);
    });

    it.each([
      ["a cursor that does not decode", { after: "not-a-cursor" }],
      ["a limit over 100", { limit: 101 }],
      ["a limit of 0", { limit: 0 }],
    ])("refuses %s with 400", async (_name, query) => {
      const { token } = await createTestUser();
      for (const path of [
        "/api/v1/organizations",
        `/api/v1/organizations/${decodeOrgId(token)}/members`,
      ]) {
        const res = await api
          .get(path)
          .query(query)
          .set("Authorization", authHeader(token));
        expect(res.status).toBe(400);
      }
    });
  });
});
