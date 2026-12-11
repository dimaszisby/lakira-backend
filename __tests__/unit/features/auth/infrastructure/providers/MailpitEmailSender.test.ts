import { jest } from "@jest/globals";
import { MailpitEmailSender } from "@/features/auth/infrastructure/providers/MailpitEmailSender.js";
import AppError from "@/utils/AppError.js";
import logger from "@/utils/logger.js";

const loggerErrorSpy = jest
  .spyOn(logger, "error")
  .mockImplementation(() => logger);

const MESSAGE = {
  to: "user@example.com",
  subject: "Verify your email",
  html: '<a href="http://localhost:3000/verify-email?token=abc">Verify</a>',
  text: "http://localhost:3000/verify-email?token=abc",
};

const build = (fetchImpl: jest.Mock<typeof fetch>) =>
  new MailpitEmailSender(
    "http://mailpit:8025",
    "noreply@example.com",
    fetchImpl as unknown as typeof fetch,
  );

describe("MailpitEmailSender", () => {
  beforeEach(() => loggerErrorSpy.mockClear());

  it("posts the message to Mailpit's send API", async () => {
    const fetchImpl = jest
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("{}", { status: 200 }));

    await build(fetchImpl).send(MESSAGE);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe("http://mailpit:8025/api/v1/send");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      From: { Email: "noreply@example.com" },
      To: [{ Email: "user@example.com" }],
      Subject: "Verify your email",
      HTML: MESSAGE.html,
      Text: MESSAGE.text,
    });
  });

  // worker-cancel-and-one-connection-per-job D-03: the request is abandoned at
  // the bound, not only the wait for it.
  it("gives the request an abort signal", async () => {
    const fetchImpl = jest
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("{}", { status: 200 }));

    await build(fetchImpl).send(MESSAGE);

    const [, init] = fetchImpl.mock.calls[0];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws when Mailpit answers with a non-2xx status", async () => {
    const fetchImpl = jest
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("bad request", { status: 400 }));

    await expect(build(fetchImpl).send(MESSAGE)).rejects.toThrow(AppError);
    await expect(build(fetchImpl).send(MESSAGE)).rejects.toThrow("HTTP 400");
  });

  it("throws when Mailpit is unreachable", async () => {
    const fetchImpl = jest
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("fetch failed"));

    await expect(build(fetchImpl).send(MESSAGE)).rejects.toThrow(
      "Mailpit email send failed: fetch failed",
    );
  });

  // #317 Y4: a failure reaches the logger as the error object, or as the
  // status Mailpit answered, never as a message string (ADR-0059).
  it("logs an unreachable Mailpit with the error itself", async () => {
    const failure = new TypeError("fetch failed");
    const fetchImpl = jest.fn<typeof fetch>().mockRejectedValue(failure);

    await expect(build(fetchImpl).send(MESSAGE)).rejects.toThrow(AppError);

    expect(loggerErrorSpy).toHaveBeenCalledWith(
      "[EMAIL:MAILPIT] failed to send email",
      { subject: MESSAGE.subject, error: failure },
    );
  });

  it("logs a non-2xx answer by its status", async () => {
    const fetchImpl = jest
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("bad request", { status: 400 }));

    await expect(build(fetchImpl).send(MESSAGE)).rejects.toThrow(AppError);

    expect(loggerErrorSpy).toHaveBeenCalledWith(
      "[EMAIL:MAILPIT] failed to send email",
      { subject: MESSAGE.subject, status: 400 },
    );
  });
});
