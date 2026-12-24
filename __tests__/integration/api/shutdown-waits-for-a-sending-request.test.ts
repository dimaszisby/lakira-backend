import http from "node:http";
import { once } from "node:events";
import { createApp } from "@/app.js";
import { buildWiredFeatures } from "@/composition/features.js";
import { buildAuthFeature } from "@/features/auth/feature.js";
import type {
  EmailMessage,
  EmailSender,
} from "@/features/auth/application/ports/EmailSender.js";
import { models } from "@/infrastructure/db/models.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import { closeHttpServer } from "@/utils/shutdown.js";
import request, { LOOPBACK } from "../../helpers/request.js";
import { createGate, openEveryGate } from "../helpers/gate.js";
import {
  authHeader,
  buildUserPayload,
  createVerifiedTestUser,
} from "../helpers/test-utils.js";

/**
 * #392 Q60 (ADR-0054's note of 2026-12-24). Two routes send an email while the caller
 * waits. Shutdown cuts a connection still open at its bound, and the handler runs on;
 * the drain did not count it, so the database closed under it.
 */
class HeldEmailSender implements EmailSender {
  sent: EmailMessage[] = [];
  gate = createGate();

  async send(message: EmailMessage): Promise<void> {
    await this.gate.pass();
    this.sent.push(message);
  }
}

let server: http.Server;
let sender: HeldEmailSender;

beforeEach(async () => {
  sender = new HeldEmailSender();
  server = http.createServer(
    createApp({
      ...buildWiredFeatures(),
      auth: buildAuthFeature({ emailSender: sender }),
    }),
  );
  server.listen(0, LOOPBACK);
  await once(server, "listening");
});

afterEach(() => {
  openEveryGate();
  server.close();
});

/** Shutdown's first two steps, with the request's connection cut while it sends. */
const shutDownDuring = async (inFlight: PromiseLike<unknown>) => {
  const outcome = Promise.resolve(inFlight).then(
    () => "answered",
    () => "cut",
  );
  await sender.gate.reached;
  await closeHttpServer(server, 20);
  expect(await outcome).toBe("cut");

  let drained = false;
  const drain = drainBackgroundTasks().then(() => {
    drained = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(drained).toBe(false);

  sender.gate.open();
  await drain;
};

describe("shutdown waits for a request that is sending an email (#392 Q60)", () => {
  it("an invite", async () => {
    const { token } = await createVerifiedTestUser();
    const { organizationId } = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString(),
    );
    const { email } = buildUserPayload();

    await shutDownDuring(
      request(server)
        .post(`/api/v1/organizations/${organizationId}/invites`)
        .set("Authorization", authHeader(token))
        .send({ email, role: "member" }),
    );

    expect(sender.sent.map((message) => message.to)).toEqual([email]);
    expect(
      await models.OrganizationInvite.count({ where: { organizationId } }),
    ).toBe(1);
  });

  it("an email change, and the notice to the old address after it", async () => {
    const payload = buildUserPayload();
    const { token } = await createVerifiedTestUser(payload);
    const { email } = buildUserPayload();

    await shutDownDuring(
      request(server)
        .post("/api/v1/auth/change-email")
        .set("Authorization", authHeader(token))
        .send({ currentPassword: payload.password, email }),
    );

    expect(sender.sent.map((message) => message.to)).toEqual([
      email,
      payload.email,
    ]);
  });
});
