import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { secret } from "../../../scripts/security/probes/secret.js";

/** The audit's offline check of a token's secret (LC-SESSION-01, #349). */
describe("the audit's check of a token's secret", () => {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = (key: string, alg = "HS256") => {
    const signed = `${encode({ alg })}.${encode({ sub: "user" })}`;
    return `${signed}.${createHmac("sha256", key).update(signed).digest("base64url")}`;
  };
  const guessable = "a-word-in-a-list";
  let dir: string;
  let wordlist: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-secret-"));
    wordlist = path.join(dir, "words.txt");
    fs.writeFileSync(wordlist, `password\n${guessable}\n`);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("fails on the secret of the example settings, and names the file, not the secret", () => {
    const example = /^JWT_SECRET=(\S+)$/m.exec(
      fs.readFileSync(".env.test.example", "utf8"),
    )![1];

    const { failures } = secret(token(example));

    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("is published in");
    expect(failures[0]).not.toContain(example);
  });

  it("passes on one that is neither published nor in the list", () => {
    expect(secret(token("Zq4-kept-to-ourselves"), wordlist)).toMatchObject({
      failures: [],
    });
  });

  it("fails on a word of the list, only when it is given", () => {
    expect(secret(token(guessable)).failures).toEqual([]);
    expect(secret(token(guessable), wordlist).failures).toEqual([
      "The token's secret is published in the word list",
    ]);
  });

  it("fails on a token that is not signed with HS256", () => {
    expect(secret(token("any", "none")).failures).toEqual([
      "The token is signed with none, not HS256",
    ]);
  });

  it("refuses what is not a token, without repeating it", () => {
    expect(() => secret("pasted-by-mistake")).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining("pasted-by-mistake"),
      }),
    );
  });
});
