import fs from "fs";
import path from "path";

/**
 * #319: the deploy and trigger rules of the workflows (audit 2026-11-14 Y65, #286).
 * Read as text, as `ci-contract-profile.test.ts` reads them: the repo has no YAML
 * parser of its own.
 */
const ROOT = path.resolve(__dirname, "../..");
const WORKFLOWS = path.join(ROOT, ".github/workflows");
const read = (file: string): string =>
  fs.readFileSync(path.join(WORKFLOWS, file), "utf-8");
const CI = "backend-ci.yml";

/** The lines of one top-level job: from `  <name>:` to the next job or the file's end. */
const jobBlock = (name: string): string => {
  const lines = read(CI).split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
};

/** The branch names listed under one trigger of the `on:` block. */
const triggerBranches = (text: string, trigger: string): string[] => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line === `  ${trigger}:`);
  if (start === -1) return [];
  const branches: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,2}[^\s#]/.test(line)) break;
    if (/^\s*#/.test(line)) continue;
    const item = /^ {6}- ["']?([^"'\s]+)["']?\s*$/.exec(line);
    if (item) branches.push(item[1]);
    // A flow list, `branches: [main, dev]`, is not how these files are written; refuse
    // it rather than read it as no branches.
    if (/branches:\s*\[/.test(line)) branches.push("<flow list>");
  }
  return branches;
};

describe("CI workflows (#319)", () => {
  // Y65: a second push to a deploying branch must not cancel a migration or a deploy
  // half-way; it queues behind it instead.
  it("does not cancel a run on a branch that deploys", () => {
    const ci = read(CI);
    const block = /^concurrency:\n((?: {2}.*\n)+)/m.exec(ci)?.[1] ?? "";
    expect(block).toContain(
      "cancel-in-progress: ${{ github.ref != 'refs/heads/staging' && github.ref != 'refs/heads/main' }}",
    );
  });

  // Y65: a deploy hook that answers 4xx or 5xx fails the job.
  it.each(["deploy_staging", "deploy_production"])(
    "posts the %s hook with curl --fail, for this run's commit",
    (job) => {
      const posts = jobBlock(job)
        .split("\n")
        .filter((line) => /\bcurl\b/.test(line));
      expect(posts).toHaveLength(1);
      // Fails on an error answer, gives up, prints nothing, and deploys this run's
      // commit rather than the branch's head when it is called.
      expect(posts[0]).toMatch(
        /curl --fail --silent --show-error --max-time \d+ -o \/dev\/null -X POST "\$\{RENDER_[A-Z]+_DEPLOY_HOOK_URL\}&ref=\$\{GITHUB_SHA\}"/,
      );
    },
  );

  // #392 Q61: the rulesets gate a merge, but nothing gated the push that follows it. A
  // deploy waited for the tests and the contract run, and not for lint, the build, the
  // spec check or the image it is about to run.
  it.each(["deploy_staging", "deploy_production"])(
    "%s waits for every check of its own run",
    (job) => {
      const needs = /^ {4}needs: \[([^\]]*)\]$/m.exec(jobBlock(job))?.[1] ?? "";
      expect(
        needs
          .split(",")
          .map((name) => name.trim())
          .sort(),
      ).toEqual(["checks", "contract_local", "image_smoke", "tests"]);
      // `always()` or `!cancelled()` would deploy past a failed check.
      expect(jobBlock(job)).toMatch(
        /^ {4}if: github\.ref == 'refs\/heads\/(staging|main)'$/m,
      );
    },
  );

  it("smokes the production image in the same workflow, on every run", () => {
    const job = jobBlock("image_smoke");
    expect(job).toContain("run: bash scripts/image-smoke.sh");
    expect(job).toContain("APP_RELEASE: ${{ github.sha }}");
    expect(job).not.toMatch(/^ {4}(if|needs|continue-on-error):/m);
    expect(job).not.toContain("continue-on-error");
  });

  // Y65: production is smoked after its deploy, as staging is.
  it("smokes production after the production deploy", () => {
    const job = jobBlock("smoke_production");
    expect(job).toMatch(/needs: deploy_production\b/);
    expect(job).toContain("if: github.ref == 'refs/heads/main'");
    expect(job).toContain("SMOKE_BASE_URL: ${{ secrets.PRODUCTION_BASE_URL }}");
    expect(job).toContain("SMOKE_EXPECTED_RELEASE: ${{ github.sha }}");
    expect(job).toContain("SMOKE_EMAIL: ${{ secrets.PRODUCTION_SMOKE_EMAIL }}");
    expect(job).toContain(
      "SMOKE_PASSWORD: ${{ secrets.PRODUCTION_SMOKE_PASSWORD }}",
    );
    expect(job).toContain("npm run test:smoke");
  });

  // #286, ADR-0113: a commit on dev is tested once, by its push. The promotion pull
  // request, opened by github-actions, takes its required checks from that run; a
  // run on the pull request too tested the same commit twice.
  it.each(
    fs
      .readdirSync(WORKFLOWS)
      .filter((file) => file.endsWith(".yml"))
      .filter((file) => /\n {2}pull_request(_target)?:/.test(read(file)))
      .filter((file) => file !== "commit-lint.yml"),
  )("%s does not run on a pull request into staging", (file) => {
    const branches = triggerBranches(read(file), "pull_request");
    expect(branches).toContain("dev");
    expect(branches).not.toContain("staging");
  });

  it("runs CI on a push to dev, which gates the promotion", () => {
    expect(triggerBranches(read(CI), "push")).toContain("dev");
    const promote = read("promote-dev-to-staging.yml");
    expect(promote).toContain("workflow_run:");
    expect(promote).toContain(
      "github.event.workflow_run.conclusion == 'success'",
    );
    expect(promote).toContain("github.event.workflow_run.head_branch == 'dev'");
  });
});
