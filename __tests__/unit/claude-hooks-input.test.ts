import { spawnSync } from "child_process";
import path from "path";

/**
 * Two hooks of Claude Code refuse calls: one checks edits, the other shell commands. Both
 * read the call with `jq`. Without it, or with a call they could not read, they found
 * nothing to refuse and let it through (#552, L84).
 */
const ROOT = path.resolve(__dirname, "../..");
const PATH = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin";

const run = (hook: string, input: string, searchPath = PATH) =>
  spawnSync(path.join(ROOT, ".claude/hooks", hook), {
    env: { PATH: searchPath, CLAUDE_PROJECT_DIR: ROOT },
    input,
    encoding: "utf-8",
  });

describe.each([
  ["protect-files.sh", { file_path: "/nowhere/src/server.ts" }],
  ["validate-bash.sh", { command: "ls" }],
])("%s", (hook, toolInput) => {
  const call = JSON.stringify({ tool_input: toolInput });

  it("lets a harmless call through", () => {
    const { status, stderr } = run(hook, call);
    expect([status, stderr]).toEqual([0, ""]);
  });

  it("refuses without jq, and says what to install", () => {
    const { status, stderr } = run(hook, call, "/nonexistent");
    expect(status).toBe(2);
    expect(stderr).toContain("Install jq");
  });

  it.each(["", "not json", "[]", "{}", '{"tool_input":"text"}'])(
    "refuses the input %j, which it cannot read",
    (input) => {
      const { status, stderr } = run(hook, input);
      expect(status).toBe(2);
      expect(stderr).toContain("could not be read");
    },
  );
});

describe("validate-bash.sh", () => {
  const status = (command: string) =>
    run("validate-bash.sh", JSON.stringify({ tool_input: { command } })).status;

  it.each([
    "npm publish",
    "git push --force origin x",
    "git reset --hard",
    "git clean -fd",
    "git add -A",
    "rm -rf /",
  ])("refuses %s", (command) => {
    expect(status(command)).toBe(2);
  });

  it.each(["npm test", "git push -u origin HEAD", "git add src/server.ts", ""])(
    "allows %j",
    (command) => {
      expect(status(command)).toBe(0);
    },
  );
});
