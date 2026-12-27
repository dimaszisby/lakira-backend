import { QueryTypes } from "sequelize";
import { buildWiredAuthFeature } from "@/composition/auth.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import { sequelize } from "@/infrastructure/db/models.js";
import { TEST_ORG_ID, createUserRow } from "../../helpers/db-fixtures.js";

/**
 * ADR-0105 (X62 of the dated run of 2026-11-29). With the queue off, the shipped default, the
 * invite and the email change sent their email inside the transaction that wrote it, so each
 * request held a pooled connection for as long as the provider took. Twenty invites at once on
 * a pool of two answered 500s on the acquire timeout. Now no transaction is open during the
 * send: each commits first, so another connection already sees what the link names. The
 * invite was sent before it was saved until ADR-0134, which left a late link dead.
 */
class ObservingSender implements EmailSender {
  sent: EmailMessage[] = [];
  failNext = 0;
  constructor(private onSend: () => Promise<void>) {}

  async send(message: EmailMessage): Promise<void> {
    await this.onSend();
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("provider down");
    }
    this.sent.push(message);
  }
}

/** Reads through the pool, outside any transaction the request holds. */
const count = async (sql: string, replacements: Record<string, unknown>) => {
  const [row] = await sequelize.query<{ n: string }>(sql, {
    replacements,
    type: QueryTypes.SELECT,
  });
  return Number(row!.n);
};

/** Connections to this database holding a transaction open while doing nothing (review L4). */
const idleInTransaction = () =>
  count(
    `SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND state LIKE 'idle in transaction%'`,
    {},
  );

describe("with the queue off, the API sends after its transaction commits (ADR-0105)", () => {
  it.each(["invite", "email change", "password reset", "verification"])(
    "holds no transaction open while the provider is called: %s",
    async (path) => {
      const open: number[] = [];
      const sender = new ObservingSender(async () => {
        open.push(await idleInTransaction());
      });
      const feature = buildWiredAuthFeature({ emailSender: sender });
      const user = await createUserRow({ password: "Current1!" });

      if (path === "invite") {
        await feature.inviteUserToOrganization.execute({
          organizationId: TEST_ORG_ID,
          email: `invitee-${user.id}@example.com`,
          role: "member",
          inviterUserId: user.id,
          inviterRole: "owner",
          inviterPasswordVersion: 0,
        });
      } else if (path === "email change") {
        await feature.requestEmailChange.execute({
          userId: user.id,
          callerSessionId: null,
          currentPassword: "Current1!",
          email: `moved-${user.id}@example.com`,
        });
      } else if (path === "password reset") {
        await feature.requestPasswordReset.execute({ email: user.email });
      } else {
        await feature.requestEmailVerification.execute({ userId: user.id });
      }

      expect(open[0]).toBe(0);
    },
  );

  it("commits the invite before it calls the provider", async () => {
    const inviter = await createUserRow();
    const email = `invitee-${inviter.id}@example.com`;
    const seen: number[] = [];
    const sender = new ObservingSender(async () => {
      seen.push(
        await count(
          "SELECT count(*) AS n FROM organization_invites WHERE email = :email",
          { email },
        ),
      );
    });
    const feature = buildWiredAuthFeature({ emailSender: sender });

    await feature.inviteUserToOrganization.execute({
      organizationId: TEST_ORG_ID,
      email,
      role: "member",
      inviterUserId: inviter.id,
      inviterRole: "owner",
      inviterPasswordVersion: 0,
    });

    // Read through another connection: committed, so nothing is held.
    expect(seen).toEqual([1]);
    expect(sender.sent).toHaveLength(1);
    expect(
      await count(
        "SELECT count(*) AS n FROM organization_invites WHERE email = :email",
        { email },
      ),
    ).toBe(1);
  });

  it("keeps the invite when the send fails, and a retry replaces it", async () => {
    const inviter = await createUserRow();
    const email = `invitee-${inviter.id}@example.com`;
    const sender = new ObservingSender(async () => undefined);
    sender.failNext = 1;
    const feature = buildWiredAuthFeature({ emailSender: sender });
    const invite = () =>
      feature.inviteUserToOrganization.execute({
        organizationId: TEST_ORG_ID,
        email,
        role: "member",
        inviterUserId: inviter.id,
        inviterRole: "owner",
        inviterPasswordVersion: 0,
      });
    const pending = () =>
      count(
        "SELECT count(*) AS n FROM organization_invites WHERE email = :email",
        { email },
      );

    await expect(invite()).rejects.toThrow("provider down");
    expect(await pending()).toBe(1);

    await expect(invite()).resolves.toBeUndefined();
    expect(await pending()).toBe(1);
    expect(sender.sent).toHaveLength(1);
  });

  it("commits the email-change token before it calls the provider", async () => {
    const user = await createUserRow({ password: "Current1!" });
    const email = `moved-${user.id}@example.com`;
    const seen: number[] = [];
    const sender = new ObservingSender(async () => {
      seen.push(
        await count(
          "SELECT count(*) AS n FROM email_change_tokens WHERE user_id = :userId AND token_hash IS NOT NULL",
          { userId: user.id },
        ),
      );
    });
    const feature = buildWiredAuthFeature({ emailSender: sender });

    await feature.requestEmailChange.execute({
      userId: user.id,
      callerSessionId: null,
      currentPassword: "Current1!",
      email,
    });

    // The confirmation first; the notice to the old address is sent after the response.
    expect(seen[0]).toBe(1);
    expect(sender.sent.filter((m) => m.to === email)).toHaveLength(1);
  });
});
