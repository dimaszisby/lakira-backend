import crypto from "node:crypto";
import { buildUserPayload, createTestUser } from "../helpers/test-utils.js";
import { appWith } from "../helpers/app-with.js";
import { models } from "@/infrastructure/db/models.js";
import {
  buildAuthFeature,
  type AuthFeatureOverrides,
} from "@/features/auth/feature.js";
import {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";

// An app of this file's own, rebuilt with a replaced auth feature where a test
// needs one (inject-features-into-routers D-05).
let api = appWith({});

class CapturingEmailSender implements EmailSender {
  public messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }
}

const installCapturingSender = (overrides?: AuthFeatureOverrides) => {
  const sender = new CapturingEmailSender();
  api = appWith({
    auth: buildAuthFeature({ emailSender: sender, ...overrides }),
  });
  return sender;
};

const restoreFeature = () => {
  api = appWith({});
};

const extractTokenFromLink = (link: string): string => {
  const match = link.match(/[?&]token=([^&\s"]+)/);
  if (!match) throw new Error(`No token in link: ${link}`);
  return decodeURIComponent(match[1]);
};

const findResetEmail = (sender: CapturingEmailSender): EmailMessage => {
  const msg = sender.messages.find((m) => /reset/i.test(m.subject));
  if (!msg)
    throw new Error("No password-reset email found in captured messages");
  return msg;
};

describe("Password reset API", () => {
  afterEach(() => {
    restoreFeature();
  });

  describe("POST /auth/forgot-password", () => {
    it("returns 200 and creates a token row when the email is registered", async () => {
      const sender = installCapturingSender();
      const { payload } = await createTestUser({}, api);

      const res = await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.data).toBeNull();
      expect(res.body.message).toMatch(/if an account exists/i);

      const tokens = await models.PasswordResetToken.findAll({
        where: { usedAt: null },
      });
      expect(tokens).toHaveLength(1);
      expect(tokens[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);

      const resetMsg = findResetEmail(sender);
      expect(resetMsg.to).toBe(payload.email);
      expect(resetMsg.text).toContain("?token=");
    });

    it("returns 200 with no token row and no email when the address is unknown (anti-enumeration)", async () => {
      const sender = installCapturingSender();

      const res = await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: "missing@example.com" });
      await drainBackgroundTasks();

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("success");
      expect(res.body.message).toMatch(/if an account exists/i);

      const tokens = await models.PasswordResetToken.findAll();
      expect(tokens).toHaveLength(0);
      expect(sender.messages).toHaveLength(0);
    });

    // #317 Y9 (kit D-03): the token writes and the send ran only for a known
    // address, before the answer, so its timing told the two apart. The answer
    // now comes first, and the work runs after it.
    it("answers before the reset email is sent, and still sends it", async () => {
      let openGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        openGate = resolve;
      });
      const messages: EmailMessage[] = [];
      api = appWith({
        auth: buildAuthFeature({
          emailSender: {
            async send(message) {
              await gate;
              messages.push(message);
            },
          },
        }),
      });
      const { payload } = await createTestUser({}, api);

      try {
        const answered = api
          .post("/api/v1/auth/forgot-password")
          .send({ email: payload.email })
          .then((res) => res.status);
        const outcome = await Promise.race([
          answered,
          new Promise((resolve) => setTimeout(() => resolve("waiting"), 2000)),
        ]);

        expect(outcome).toBe(200);
        expect(messages).toHaveLength(0);
      } finally {
        openGate();
      }
      await drainBackgroundTasks();
      expect(messages.filter((m) => /reset/i.test(m.subject))).toHaveLength(1);
    });

    it("invalidates prior unused tokens on subsequent requests", async () => {
      installCapturingSender();
      const { payload } = await createTestUser({}, api);

      await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();
      await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();

      const tokens = await models.PasswordResetToken.findAll({
        order: [["createdAt", "ASC"]],
      });
      expect(tokens).toHaveLength(2);
      expect(tokens[0].usedAt).not.toBeNull();
      expect(tokens[1].usedAt).toBeNull();
    });

    it("rejects non-POST methods with 405", async () => {
      const res = await api.get("/api/v1/auth/forgot-password");
      expect(res.status).toBe(405);
    });

    it("validates email format", async () => {
      installCapturingSender();
      const res = await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: "not-an-email" });
      await drainBackgroundTasks();
      expect(res.status).toBe(400);
    });
  });

  describe("POST /auth/reset-password", () => {
    it("resets the password with a valid token, then login succeeds with the new password", async () => {
      const sender = installCapturingSender();
      const { payload } = await createTestUser({}, api);

      const forgotRes = await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();
      expect(forgotRes.status).toBe(200);
      const rawToken = extractTokenFromLink(findResetEmail(sender).text);

      const newPassword = "BrandNewPass123!";
      const resetRes = await api.post("/api/v1/auth/reset-password").send({
        token: rawToken,
        password: newPassword,
        passwordConfirmation: newPassword,
      });

      expect(resetRes.status).toBe(200);
      expect(resetRes.body.status).toBe("success");
      expect(resetRes.body.data).toBeNull();
      expect(resetRes.body.message).toMatch(/please log in/i);

      const tokenRows = await models.PasswordResetToken.findAll();
      expect(tokenRows.every((t) => t.usedAt !== null)).toBe(true);

      const loginRes = await api.post("/api/v1/auth/login").send({
        email: payload.email,
        password: newPassword,
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data).toHaveProperty("token");
    });

    it("rejects token reuse with a generic 400", async () => {
      const sender = installCapturingSender();
      const { payload } = await createTestUser({}, api);

      await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();
      const rawToken = extractTokenFromLink(findResetEmail(sender).text);

      const newPassword = "BrandNewPass123!";
      const first = await api.post("/api/v1/auth/reset-password").send({
        token: rawToken,
        password: newPassword,
        passwordConfirmation: newPassword,
      });
      expect(first.status).toBe(200);

      const replay = await api.post("/api/v1/auth/reset-password").send({
        token: rawToken,
        password: "AnotherPass123!",
        passwordConfirmation: "AnotherPass123!",
      });
      expect(replay.status).toBe(400);
      expect(replay.body.message).toBe("Invalid or expired reset token");
    });

    // #351, credential-changes D-11: the token is spent by one conditional
    // update, so two resets racing with it set one password.
    it("sets one password when two resets race with the same token", async () => {
      const sender = installCapturingSender();
      const { payload } = await createTestUser({}, api);
      await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();
      const rawToken = extractTokenFromLink(findResetEmail(sender).text);
      const reset = (password: string) =>
        api.post("/api/v1/auth/reset-password").send({
          token: rawToken,
          password,
          passwordConfirmation: password,
        });

      const [first, second] = await Promise.all([
        reset("RaceWinnerOne123!"),
        reset("RaceWinnerTwo123!"),
      ]);

      expect([first.status, second.status].sort()).toEqual([200, 400]);
      const winner =
        first.status === 200 ? "RaceWinnerOne123!" : "RaceWinnerTwo123!";
      const loser =
        first.status === 200 ? "RaceWinnerTwo123!" : "RaceWinnerOne123!";
      const login = (password: string) =>
        api.post("/api/v1/auth/login").send({ email: payload.email, password });
      expect((await login(winner)).status).toBe(200);
      expect((await login(loser)).status).toBe(401);
    });

    // #373 Z3: two forgot-password requests racing can each void the earlier
    // links and then insert one, leaving two live. A reset ends both.
    it("voids every other live reset link of the user", async () => {
      const sender = installCapturingSender();
      const { payload } = await createTestUser({}, api);
      await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();
      const rawToken = extractTokenFromLink(findResetEmail(sender).text);
      // The second link the race leaves, seeded as it would be stored.
      const user = await models.User.findOne({
        where: { email: payload.email },
      });
      const otherRaw = crypto.randomBytes(32).toString("base64url");
      await models.PasswordResetToken.create({
        userId: user!.id,
        tokenHash: crypto.createHash("sha256").update(otherRaw).digest("hex"),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        usedAt: null,
      });
      const reset = (token: string, password: string) =>
        api.post("/api/v1/auth/reset-password").send({
          token,
          password,
          passwordConfirmation: password,
        });

      expect((await reset(rawToken, "FirstNewPass123!")).status).toBe(200);

      const other = await reset(otherRaw, "SecondNewPass123!");
      expect(other.status).toBe(400);
      expect(other.body.message).toBe("Invalid or expired reset token");
      expect(
        await models.PasswordResetToken.count({
          where: { userId: user!.id, usedAt: null },
        }),
      ).toBe(0);
    });

    it("rejects an expired token with the same generic 400", async () => {
      const sender = installCapturingSender();
      const { payload } = await createTestUser({}, api);

      await api
        .post("/api/v1/auth/forgot-password")
        .send({ email: payload.email });
      await drainBackgroundTasks();
      const rawToken = extractTokenFromLink(findResetEmail(sender).text);

      await models.PasswordResetToken.update(
        { expiresAt: new Date(Date.now() - 60 * 1000) },
        { where: {} },
      );

      const res = await api.post("/api/v1/auth/reset-password").send({
        token: rawToken,
        password: "BrandNewPass123!",
        passwordConfirmation: "BrandNewPass123!",
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid or expired reset token");
    });

    it("rejects an unknown token with the same generic 400", async () => {
      installCapturingSender();
      const res = await api.post("/api/v1/auth/reset-password").send({
        token: "this-token-was-never-issued",
        password: "BrandNewPass123!",
        passwordConfirmation: "BrandNewPass123!",
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid or expired reset token");
    });

    it("rejects mismatched password and confirmation", async () => {
      installCapturingSender();
      const res = await api.post("/api/v1/auth/reset-password").send({
        token: "anything",
        password: "abcdefgh",
        passwordConfirmation: "ijklmnop",
      });
      expect(res.status).toBe(400);
    });

    it("rejects non-POST methods with 405", async () => {
      const res = await api.get("/api/v1/auth/reset-password");
      expect(res.status).toBe(405);
    });
  });
});

describe("Password reset — sanity check on user payload helper", () => {
  it("buildUserPayload yields a unique email per call", () => {
    expect(buildUserPayload().email).not.toBe(buildUserPayload().email);
  });
});
