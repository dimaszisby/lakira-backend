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
const jobBlock = (name: string, file: string = CI): string => {
  const lines = read(file).split("\n");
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

const STAGING_CHECK = "staging-check.yml";

/** The steps of a job, each from its `- name:` line to the next. */
const steps = (job: string): string[] =>
  job.split(/^(?= {6}- name: )/m).filter((part) => /^ {6}- name: /.test(part));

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

// #478, ADR-0135: staging was down for two weeks and only a deploy would have said so.
describe("the daily staging check (#478)", () => {
  const smoke = () => jobBlock("smoke", STAGING_CHECK);
  const report = () => jobBlock("report", STAGING_CHECK);

  it("runs once a day, and by hand", () => {
    const text = read(STAGING_CHECK);
    expect(text).toMatch(/^ {4}- cron: "\d{1,2} \d{1,2} \* \* \*"$/m);
    expect(text).toMatch(/^ {2}workflow_dispatch:$/m);
    // A pull request's or a push's run would open an issue about staging.
    expect(text).not.toMatch(/^ {2}(push|pull_request|pull_request_target):/m);
  });

  // A schedule runs on dev. The suite that matches what is deployed is staging's own.
  it("tests the staging branch, and expects its newest commit", () => {
    expect(smoke()).toMatch(
      /uses: actions\/checkout@v4\n {8}with:\n {10}ref: staging\n/,
    );
    expect(smoke()).toContain(
      'run: SMOKE_EXPECTED_RELEASE="$(git rev-parse HEAD)" npm run test:smoke',
    );
    expect(smoke()).not.toContain("github.sha");
    expect(smoke()).not.toContain("continue-on-error");
  });

  it("gives the staging secrets to the smoke step alone", () => {
    const withSecrets = steps(smoke()).filter((step) =>
      step.includes("secrets."),
    );
    expect(withSecrets).toHaveLength(1);
    for (const line of [
      "SMOKE_BASE_URL: ${{ secrets.STAGING_BASE_URL }}",
      "SMOKE_EMAIL: ${{ secrets.STAGING_SMOKE_EMAIL }}",
      "SMOKE_PASSWORD: ${{ secrets.STAGING_SMOKE_PASSWORD }}",
    ]) {
      expect(withSecrets[0]).toContain(line);
    }
    expect(read(STAGING_CHECK).match(/secrets\./g)).toHaveLength(3);
  });

  it("lets only the report write issues", () => {
    const text = read(STAGING_CHECK);
    expect(text).toMatch(/^permissions:\n {2}contents: read\n\n/m);
    expect(text.match(/: write/g)).toHaveLength(1);
    expect(report()).toMatch(
      /^ {4}permissions:\n {6}contents: read\n {6}issues: write\n/m,
    );
  });

  // Without !cancelled() the report is skipped when the smoke fails, which is when it
  // is needed.
  it("reports whatever the smoke ended with", () => {
    expect(report()).toMatch(/^ {4}needs: smoke$/m);
    expect(report()).toContain("!cancelled() &&");
    expect(report()).toContain("RESULT: ${{ needs.smoke.result }}");
    expect(report()).toContain("staging-alert.ts");
    expect(report()).toContain("--apply");
  });

  it("can fail on purpose, only when asked by hand", () => {
    const drill = steps(smoke()).filter((step) => /drill/i.test(step));
    expect(drill).toHaveLength(1);
    expect(drill[0]).toMatch(/^ {8}if: inputs\.drill$/m);
    expect(drill[0]).toMatch(/^ {10}exit 1$/m);
    expect(read(STAGING_CHECK)).toMatch(/^ {8}default: false$/m);
  });

  // A fork has no staging of its own yet; without this its check fails every day.
  it("runs only in the repository it names", () => {
    for (const job of [smoke(), report()]) {
      expect(job).toMatch(
        /^ {4}if: .*github\.repository == '[\w.-]+\/[\w.-]+'/m,
      );
    }
  });
});
