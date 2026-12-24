import { inspect } from "node:util";
import { jest } from "@jest/globals";
import { ResendEmailSender } from "@/features/auth/infrastructure/providers/ResendEmailSender.js";
import AppError from "@/utils/AppError.js";
import logger from "@/utils/logger.js";

const MESSAGE = {
  to: "someone@example.com",
  subject: "Reset your password",
  html: '<a href="http://localhost:3000/reset-password?token=abc">Reset</a>',
  text: "http://localhost:3000/reset-password?token=abc",
};

const loggerErrorSpy = jest
  .spyOn(logger, "error")
  .mockImplementation(() => logger);

const build = (result: { error: Record<string, unknown> | null }) => {
  const send = jest.fn(async () => result);
  const client = { emails: { send } } as any;
  const sut = new ResendEmailSender(
    "unused-key",
    "noreply@example.com",
    client,
  );
  return { sut, send };
};

describe("ResendEmailSender", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("sends through the Resend client", async () => {
    const { sut, send } = build({ error: null });

    await sut.send(MESSAGE);

    expect(send).toHaveBeenCalledWith({
      from: "noreply@example.com",
      to: "someone@example.com",
      subject: "Reset your password",
      html: MESSAGE.html,
      text: MESSAGE.text,
    });
    expect(loggerErrorSpy).not.toHaveBeenCalled();
  });

  // #422 K5: the provider's sentence can repeat what it was sent, and the logger masks quoted
  // values only for a database error. So its code and status are kept, and its text is not.
  it("throws the provider's code and status on a failed send, and none of its text", async () => {
    const { sut } = build({
      error: {
        name: "validation_error",
        statusCode: 422,
        message: `Invalid \`to\` field: ${MESSAGE.to}`,
      },
    });

    const thrown = await sut.send(MESSAGE).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as Error).message).toBe(
      "Resend email send failed: validation_error (HTTP 422)",
    );

    // #317 Y4: the logger gets the error it throws, as the object (ADR-0059).
    expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
    const [, meta] = loggerErrorSpy.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(meta).toEqual({ subject: "Reset your password", error: thrown });
    // `inspect` shows an error's message and stack, which JSON leaves out.
    const written = inspect(loggerErrorSpy.mock.calls, { depth: null });
    expect(written).toContain("validation_error (HTTP 422)");
    expect(written).not.toContain(MESSAGE.to);
    expect(written).not.toContain("Invalid");
    expect(written).not.toContain("token=");
  });

  it.each([
    [{ name: "application_error", statusCode: null }, "application_error"],
    [{ name: "rate_limit_exceeded" }, "rate_limit_exceeded"],
    [{ statusCode: 500 }, "unknown_error (HTTP 500)"],
    [{ name: MESSAGE.to, statusCode: 422 }, "unknown_error (HTTP 422)"],
    [
      { name: `validation_error\n${MESSAGE.to}`, statusCode: 422 },
      "unknown_error (HTTP 422)",
    ],
    [{ name: "a".repeat(65), statusCode: 422 }, "unknown_error (HTTP 422)"],
    [{ name: "validation_error", statusCode: MESSAGE.to }, "validation_error"],
    [{}, "unknown_error"],
  ])("names a failure of the shape %j as %s", async (error, named) => {
    const { sut } = build({ error: { message: MESSAGE.to, ...error } });

    await expect(sut.send(MESSAGE)).rejects.toThrow(
      new AppError(`Resend email send failed: ${named}`, 500),
    );
  });

  // The library prints every failure itself, raw, unless NODE_ENV is "production": staging
  // did (#422). It is silenced through a private method, so this runs the real library.
  describe("with the real library", () => {
    const refusal = JSON.stringify({
      name: "validation_error",
      statusCode: 422,
      message: `Invalid \`to\` field: ${MESSAGE.to}`,
    });
    const cases: [string, () => Promise<Response>, string][] = [
      [
        "a refusal",
        async () => new Response(refusal, { status: 422 }),
        "validation_error (HTTP 422)",
      ],
      [
        "an answer that is not JSON",
        async () => new Response(`<p>${MESSAGE.to}</p>`, { status: 502 }),
        "application_error (HTTP 502)",
      ],
      [
        "no answer",
        async () => {
          throw new TypeError(`fetch failed for ${MESSAGE.to}`);
        },
        "application_error",
      ],
    ];

    it.each(cases)("prints nothing on %s", async (_name, answer, named) => {
      const printed = (["log", "info", "warn", "error", "debug"] as const).map(
        (method) =>
          jest.spyOn(console, method).mockImplementation(() => undefined),
      );
      const fetchSpy = jest.spyOn(globalThis, "fetch");
      fetchSpy.mockImplementation(answer);
      try {
        const sut = new ResendEmailSender("re_unused", "noreply@example.com");

        await expect(sut.send(MESSAGE)).rejects.toThrow(
          new AppError(`Resend email send failed: ${named}`, 500),
        );

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(printed.flatMap((spy) => spy.mock.calls)).toEqual([]);
      } finally {
        fetchSpy.mockRestore();
        printed.forEach((spy) => spy.mockRestore());
      }
    });
  });
});
