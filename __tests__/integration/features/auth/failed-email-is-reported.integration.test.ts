import * as Sentry from "@sentry/node";
import { buildWiredAuthFeature } from "@/composition/auth.js";
import type { EmailSender } from "@/features/auth/application/ports/EmailSender.js";
import type { MessageQueuePort } from "@/shared/application/ports/MessageQueuePort.js";
import { drainBackgroundTasks } from "@/utils/background-tasks.js";
import {
  SENTRY_DATA_COLLECTION,
  SENTRY_SCRUB_HOOKS,
} from "@/utils/sentry-scrub.js";
import { appWith } from "../../helpers/app-with.js";
import { authHeader, buildUserPayload } from "../../helpers/test-utils.js";

/**
 * #425 K65. With the queue off, or when a publish fails, the API sends an email itself, once,
 * after it has answered. With no copy on the broker a failed send loses the email, and only a
 * log line said so: "your password was changed" cannot be asked for again. It is reported to
 * Sentry now, by the task's name and nothing else.
 */
const provider = { down: false };
const sender: EmailSender = {
  send: async () => {
    if (provider.down) throw new Error("provider down");
  },
};

const unreachableBroker: MessageQueuePort = {
  isEnabled: () => true,
  publish: async () => {
    throw new Error("broker unreachable");
  },
  close: async () => undefined,
};

type Api = ReturnType<typeof appWith>;
type Payload = ReturnType<typeof buildUserPayload>;

const EMAILS: {
  task: string;
  /** Asks for the email over HTTP, as a user who has signed in. */
  ask: (api: Api, payload: Payload, token: string) => PromiseLike<unknown>;
  status: number;
}[] = [
  {
    task: "verification-email:resend",
    ask: (api, _payload, token) =>
      api
        .post("/api/v1/auth/resend-verification")
        .set("Authorization", authHeader(token)),
    status: 200,
  },
  {
    task: "password-reset-request",
    ask: (api, { email }) =>
      api.post("/api/v1/auth/forgot-password").send({ email }),
    status: 200,
  },
  {
    task: "account-notice:password_changed",
    ask: (api, { password }, token) =>
      api
        .post("/api/v1/auth/change-password")
        .set("Authorization", authHeader(token))
        .send({
          currentPassword: password,
          password: "BrandNewPass123!",
          passwordConfirmation: "BrandNewPass123!",
        }),
    status: 200,
  },
  // Its confirmation fails too. That one is sent before the answer and only logged: whoever
  // asked sees no email come, and asks again.
  {
    task: "account-notice:email_change_requested",
    ask: (api, { email, password }, token) =>
      api
        .post("/api/v1/auth/change-email")
        .set("Authorization", authHeader(token))
        .send({ currentPassword: password, email: `moved-${email}` }),
    status: 202,
  },
];

/** What Sentry would have been sent: the app's hooks, and a transport that keeps the body. */
const reports: Sentry.ErrorEvent[] = [];
const sentry = new Sentry.NodeClient({
  dsn: "https://public@sentry.example/1",
  integrations: [],
  stackParser: Sentry.defaultStackParser,
  dataCollection: SENTRY_DATA_COLLECTION,
  transport: (options) =>
    Sentry.createTransport(options, async ({ body }) => {
      const text =
        typeof body === "string" ? body : new TextDecoder().decode(body);
      // An envelope: its header, then the item's header and the item.
      reports.push(JSON.parse(text.split("\n")[2]!) as Sentry.ErrorEvent);
      return { statusCode: 200 };
    }),
  ...SENTRY_SCRUB_HOOKS,
});

/** Everything reported so far, once the tasks behind it have settled. */
const reported = async () => {
  await drainBackgroundTasks();
  await sentry.flush(2_000);
  return reports;
};

describe.each([
  ["the queue is off", undefined],
  ["the publish fails", unreachableBroker],
])("a failed email is reported when %s", (_when, messageQueue) => {
  beforeAll(() => {
    sentry.init();
    Sentry.getCurrentScope().setClient(sentry);
  });
  beforeEach(() => {
    provider.down = false;
    reports.length = 0;
  });
  afterAll(() => Sentry.getCurrentScope().setClient(undefined));

  it.each(EMAILS)(
    "$task, once, with no address, and the request succeeds",
    async ({ task, ask, status }) => {
      const api = appWith({
        auth: buildWiredAuthFeature({ emailSender: sender, messageQueue }),
      });
      const payload = buildUserPayload();
      const registered = await api.post("/api/v1/auth/register").send(payload);
      expect(registered.status).toBe(201);
      expect(await reported()).toEqual([]);

      provider.down = true;
      const res = (await ask(
        api,
        payload,
        registered.body.data.token as string,
      )) as { status: number };

      expect(res.status).toBe(status);
      const events = await reported();
      expect(
        events.map(({ exception, tags }) => ({
          error: exception?.values?.map(({ value }) => value),
          tags,
        })),
      ).toEqual([{ error: ["provider down"], tags: { task } }]);
      expect(JSON.stringify(events)).not.toContain("@example.com");
    },
  );
});
