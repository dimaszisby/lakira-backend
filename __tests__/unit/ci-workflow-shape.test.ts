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

/** The names of a workflow's jobs. */
const jobNames = (file: string): string[] =>
  [
    ...read(file)
      .replace(/^[\s\S]*?^jobs:$/m, "")
      .matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm),
  ].map((match) => match[1]);

const workflowFiles = (): string[] =>
  fs.readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file));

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
      const condition = {
        deploy_staging: "if: github.ref == 'refs/heads/staging'",
        // #316: nothing to deploy to until the owner turns it on.
        deploy_production:
          "if: github.ref == 'refs/heads/main' && vars.PRODUCTION_DEPLOY_ENABLED == 'true'",
      }[job];
      expect(
        jobBlock(job)
          .split("\n")
          .filter((line) => /^ {4}if:/.test(line)),
      ).toEqual([`    ${condition}`]);
    },
  );

  it("smokes the production image in the same workflow, on every run", () => {
    const job = jobBlock("image_smoke");
    expect(job).toContain("run: bash scripts/image-smoke.sh");
    expect(job).toContain("APP_RELEASE: ${{ github.sha }}");
    expect(job).not.toMatch(/^ {4}(if|needs|continue-on-error):/m);
    expect(job).not.toContain("continue-on-error");
  });

  // #316: a release is a merge commit, which staging never ran, so a gate that expects
  // github.sha refuses every release.
  it("expects staging to run its own newest commit, with the files of main", () => {
    const job = jobBlock("deploy_production");
    const gate = steps(job).find((step) => step.includes("test:smoke")) ?? "";
    expect(gate).not.toContain("github.sha");
    expect(gate).not.toContain("GITHUB_SHA");
    expect(gate).toMatch(
      /^ {10}SMOKE_EXPECTED_RELEASE="\$\(bash scripts\/staging-commit\.sh\)"\n {10}export SMOKE_EXPECTED_RELEASE\n {10}npm run test:smoke$/m,
    );
    // Nothing is migrated or deployed before the gate.
    const order = ["test:smoke", "migrate:production:ci", "curl "].map((text) =>
      steps(job).findIndex((step) => step.includes(text)),
    );
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(order).not.toContain(-1);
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
      /uses: actions\/checkout@\S+ # \S+\n {8}with:\n {10}ref: staging\n/,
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
    expect(report()).toContain("staging-alert.ts");
    expect(report()).toContain("--apply");
  });

  // #551 L60: the job's own result is a failure too when the checkout or the install
  // fails, which says nothing about staging.
  it("reports the outcome of the smoke step, not of the whole job", () => {
    const step = steps(smoke()).find((part) => part.includes("test:smoke"));
    expect(step).toMatch(/^ {8}id: smoke$/m);
    expect(smoke()).toMatch(
      /^ {4}outputs:\n(?: {6}#.*\n)* {6}smoke: \$\{\{ steps\.smoke\.outcome \}\}$/m,
    );
    // Empty when the job ended before it had steps; the script refuses an empty one.
    expect(report()).toContain(
      "RESULT: ${{ needs.smoke.outputs.smoke || 'skipped' }}",
    );
    expect(report()).not.toContain("needs.smoke.result");
  });

  // Staging that hangs is a failed test only if the step ends before its job does.
  it("ends a smoke that hangs before the job's own limit", () => {
    const step = steps(smoke()).find((part) => part.includes("test:smoke"));
    const minutes = (text = "", indent: number) =>
      Number(
        new RegExp(`^ {${indent}}timeout-minutes: (\\d+)$`, "m").exec(
          text,
        )?.[1],
      );
    // Leaves the checkout and an install without a cache the rest.
    expect(minutes(smoke(), 4) - minutes(step, 8)).toBeGreaterThanOrEqual(5);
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

// #261, ADR-0162. What the job does is tested in `release.test.ts`.
describe("the release workflow (#261)", () => {
  const RELEASE = "release.yml";
  const job = () => jobBlock("release", RELEASE);

  it("runs on a push to main, and on nothing else", () => {
    expect(read(RELEASE)).toMatch(
      /^on:\n {2}push:\n {4}branches:\n {6}- main\n\n/m,
    );
  });

  // Two releases in a row must each finish, or one of them gets no tag.
  it("lets a release that is running finish", () => {
    expect(read(RELEASE)).toMatch(
      /^concurrency:\n {2}group: release\n {2}cancel-in-progress: false$/m,
    );
  });

  // Whatever runs in this job can change the repository.
  it("runs GitHub's own actions and the script, and installs nothing", () => {
    expect(jobNames(RELEASE)).toEqual(["release"]);
    expect(
      [...job().matchAll(/uses: ([^@\s]+)@/g)].map((match) => match[1]),
    ).toEqual(["actions/checkout", "actions/setup-node"]);
    expect(job()).toMatch(/^ {10}persist-credentials: false$/m);
    expect(job().match(/^ +run: .*/gm)).toEqual([
      "        run: node scripts/github/release.ts publish",
    ]);
    const script = fs.readFileSync(
      path.join(ROOT, "scripts/github/release.ts"),
      "utf-8",
    );
    const imports = [...script.matchAll(/\bfrom "([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((name) => !name.startsWith("node:"))).toEqual([]);
  });

  it("gives its token to the script alone", () => {
    const withToken = steps(job()).filter((step) => /token/i.test(step));
    expect(withToken).toHaveLength(1);
    expect(withToken[0]).toContain("release.ts publish");
  });
});

// #507, ADR-0145: every step of a deploy job could read staging's secrets, the install and
// the build included, and an action was whatever its owner pointed `v4` at.
describe("what a workflow run may read and run (#507)", () => {
  const GITHUB = path.join(ROOT, ".github");
  const withoutComments = (text: string) => text.replace(/^\s*#.*$/gm, "");
  const secretsIn = (text: string) =>
    [...withoutComments(text).matchAll(/\bsecrets\b(?:\.([A-Z0-9_]+))?/g)]
      // The whole context, as in `toJSON(secrets)` or `secrets: inherit`, is every one.
      .map((match) => match[1] ?? "<all>")
      .sort();

  // The whole list: a secret in a new place is added here, or it is not set there.
  it("gives each secret to the steps that use it, and to nothing else", () => {
    const smoke = (environment: string) => [
      `${environment}_BASE_URL`,
      `${environment}_SMOKE_EMAIL`,
      `${environment}_SMOKE_PASSWORD`,
    ];
    const held: Record<string, string[]> = {};
    for (const file of workflowFiles()) {
      for (const job of jobNames(file)) {
        for (const step of steps(jobBlock(job, file))) {
          const name = /- name: (.*)/.exec(step)?.[1];
          const secrets = secretsIn(step);
          if (secrets.length) held[`${job}: ${name}`] = secrets;
        }
      }
    }

    expect(held).toEqual({
      "deploy_staging: Run DB migrations (staging)": ["STAGING_DATABASE_URL"],
      "deploy_staging: Trigger staging deploy": [
        "RENDER_STAGING_DEPLOY_HOOK_URL",
      ],
      "smoke_staging: Run smoke tests (staging)": smoke("STAGING"),
      "deploy_production: Verify staging is healthy (smoke gate)":
        smoke("STAGING"),
      "deploy_production: Run DB migrations (production)": [
        "PRODUCTION_DATABASE_URL",
      ],
      "deploy_production: Trigger production deploy": [
        "RENDER_PRODUCTION_DEPLOY_HOOK_URL",
      ],
      "smoke_production: Run smoke tests (production)": smoke("PRODUCTION"),
      "smoke: Run smoke tests (staging)": smoke("STAGING"),
    });
  });

  // The whole list, as above. A job whose workflow sets no permissions gets GitHub's
  // default, which may be to write.
  it("lets only these write to the repository, and has every workflow say what it may", () => {
    const writes = workflowFiles().flatMap((file) => {
      const text = withoutComments(read(file));
      expect(text).toMatch(/^permissions:\n {2}\S/m);
      expect(text).not.toContain("write-all");
      return [...text.matchAll(/^( *)([a-z-]+): write$/gm)].map(
        (match) =>
          `${file}, ${match[1].length === 2 ? "every job" : "one job"}: ${match[2]}`,
      );
    });
    expect(writes).toEqual([
      "promote-dev-to-staging.yml, every job: pull-requests",
      "release.yml, one job: contents",
      "staging-check.yml, one job: issues",
    ]);
  });

  it.each(workflowFiles())("%s sets no secret outside a step", (file) => {
    let outside = read(file);
    for (const job of jobNames(file)) {
      for (const step of steps(jobBlock(job, file))) {
        outside = outside.replace(step.trimEnd(), "");
      }
    }
    expect(secretsIn(outside)).toEqual([]);
  });

  it("pins every action by commit, with its version beside it", () => {
    const files = (fs.readdirSync(GITHUB, { recursive: true }) as string[])
      .filter((file) => /^(workflows|actions)\/.*\.ya?ml$/.test(file))
      .sort();
    const uses = files.flatMap((file) =>
      fs
        .readFileSync(path.join(GITHUB, file), "utf-8")
        .split("\n")
        .filter((line) => /^\s*(- )?uses:/.test(line))
        .map((line) => ({ file, action: line.replace(/^.*?uses:\s*/, "") }))
        // An action of this repository is the commit that runs.
        .filter(({ action }) => !action.startsWith("./")),
    );
    expect(files).toContain("actions/install-deps/action.yml");
    expect(uses.length).toBeGreaterThan(0);
    expect(
      uses.filter(
        ({ action }) =>
          !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(action),
      ),
    ).toEqual([]);

    // One version of each, so that none is left behind.
    const pins = [...new Set(uses.map(({ action }) => action))];
    const names = pins.map((pin) => pin.split("@")[0]);
    expect(names).toEqual([...new Set(names)]);
  });

  it("has Dependabot keep the pins current, in both places they are", () => {
    const text = fs.readFileSync(path.join(GITHUB, "dependabot.yml"), "utf-8");
    expect(text).toMatch(/^ {2}- package-ecosystem: github-actions$/m);
    // "/" reads the workflows only.
    expect(text).toMatch(
      /^ {4}directories:\n {6}- "\/"\n {6}- "\/\.github\/actions\/\*"$/m,
    );
  });

  // #510, ADR-0147. A new Node major is a decision of its own (ADR-0046).
  it("has Dependabot keep the production image's Node release current, within its major", () => {
    const text = fs.readFileSync(path.join(GITHUB, "dependabot.yml"), "utf-8");
    const docker = text
      .split(/^(?= {2}- package-ecosystem: )/m)
      .find((entry) => /^ {2}- package-ecosystem: docker$/m.test(entry));
    expect(docker).toMatch(/^ {4}directory: "\/"$/m);
    expect(docker).toMatch(/^ {6}interval: weekly$/m);
    expect(docker).toMatch(/^ {6}default-days: 7$/m);
    expect(docker).toMatch(
      /^ {4}ignore:\n {6}- dependency-name: node\n {8}update-types: \["version-update:semver-major"\]$/m,
    );
  });

  it("installs the contract check's Python packages by hash, in each job that runs it", () => {
    const requirements = path.join(ROOT, "tests/contract/schemathesis");
    const installs = workflowFiles().flatMap(
      (file) => read(file).match(/\bpip3? install\b.*/g) ?? [],
    );
    expect(new Set(installs)).toEqual(
      new Set([
        "pip install --require-hashes -r tests/contract/schemathesis/requirements.txt",
      ]),
    );

    // The generated list holds what its source asks for.
    const [source, locked] = ["requirements.in", "requirements.txt"].map(
      (file) => fs.readFileSync(path.join(requirements, file), "utf-8"),
    );
    const wanted = source.match(/^[\w.-]+==\S+$/gm) ?? [];
    expect(wanted.length).toBeGreaterThan(0);
    const entries = locked.split("\n");
    for (const pin of wanted) expect(entries).toContain(`${pin} \\`);
  });
});
