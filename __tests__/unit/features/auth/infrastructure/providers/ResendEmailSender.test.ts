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

const build = (result: { error: { message: string } | null }) => {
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

  it("throws on a failed send and logs no recipient or body (ADR-0049)", async () => {
    const { sut } = build({ error: { message: "rate limited" } });

    const thrown = await sut.send(MESSAGE).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as Error).message).toBe(
      "Resend email send failed: rate limited",
    );

    // #317 Y4: the logger gets the error it throws, as the object, never the
    // provider's message as a string (ADR-0059).
    expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
    const [, meta] = loggerErrorSpy.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(meta).toEqual({ subject: "Reset your password", error: thrown });
    expect(JSON.stringify(meta)).not.toContain("someone@example.com");
    expect(JSON.stringify(meta)).not.toContain("token=");
  });
});
