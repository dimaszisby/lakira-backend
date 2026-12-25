import { inspect } from "node:util";
import { describe, expect, it } from "@jest/globals";
import { isTerminalMessageError } from "@/shared/application/errors/TerminalMessageError.js";
import { readJobBody } from "@/shared/application/messaging/job-body.js";

const refusalOf = (content: string): unknown => {
  try {
    readJobBody(Buffer.from(content));
  } catch (error) {
    return error;
  }
  throw new Error("The body was accepted.");
};

describe("readJobBody", () => {
  it("returns a JSON object", () => {
    expect(readJobBody(Buffer.from('{"userId":"u-1"}'))).toEqual({
      userId: "u-1",
    });
  });

  // #458: the parser's own error quotes the text it could not read, and it went to Sentry as the
  // refusal's cause. A parked job's report never carries its body (ADR-0103). Each of these is
  // one that JSON.parse quotes, or gives a place in.
  it.each([
    ["text that is not JSON", "quokka is not JSON"],
    ["an object cut off", '{"email":"quokka@example.com"'],
    ["a wrong token in an object", '{"email": quokka}'],
    ["a line break in a string", '{"email":"quokka\n"}'],
    ["JSON that is not an object", '["quokka"]'],
    ["a JSON string", '"quokka"'],
  ])("refuses %s for good, repeating none of it", (_what, content) => {
    const refusal = refusalOf(content);

    expect(isTerminalMessageError(refusal)).toBe(true);
    // Its message, stack, causes and own properties, as far down as they go.
    const everything = inspect(refusal, { depth: Infinity, showHidden: true });
    expect(everything).not.toContain("quokka");
    expect(everything).not.toContain("email");
  });
});
