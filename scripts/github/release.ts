/**
 * release.ts — number a release on `dev`, and tag it on `main` (#261, ADR-0162).
 *
 * Usage:
 *   npm run release:prepare -- minor         # or major, patch, or a greater x.y.z
 *   npm run release:notes -- 0.2.0           # print what that version's release page says
 *   node scripts/github/release.ts publish   # `.github/workflows/release.yml` runs this
 *
 * `prepare` runs on a new branch from `dev`. It sets the number in package.json and
 * package-lock.json, and adds a section to CHANGELOG.md with the commits `dev` gained since
 * the last one. It commits nothing: the change goes through a pull request, then to `main`
 * with the next release. `publish` runs there. It tags the release and makes its page if the
 * number is new, and does nothing if it is not.
 *
 * Node runs this file as it is, so it uses Node's own modules alone and only types that can
 * be stripped. The job that publishes may write to the repository, and installs nothing.
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const CHANGELOG = "CHANGELOG.md";
/** What `bootstrap-fork.sh` sets: a fork that has numbered no release yet. */
const NO_RELEASE = "0.0.0";

const parse = (version: string): number[] => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`"${version}" is not a version: x.y.z`);
  return match.slice(1).map(Number);
};

/** The version after `current`: the next major, minor or patch, or a greater x.y.z. */
export const nextVersion = (current: string, bump: string): string => {
  const now = parse(current);
  const [major, minor, patch] = now;
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  if (!/^\d+\.\d+\.\d+$/.test(bump)) {
    throw new Error(`"${bump}" is none of major, minor, patch and x.y.z`);
  }
  const next = parse(bump);
  const first = next.findIndex((part, index) => part !== now[index]);
  if (first === -1 || next[first] < now[first]) {
    throw new Error(`${bump} is not greater than the current ${current}`);
  }
  return bump;
};

const GROUPS = [
  { title: "Breaking changes", type: /^\w+(\([^)]*\))?!:/ },
  { title: "Features", type: /^feat(\([^)]*\))?:/ },
  { title: "Fixes", type: /^fix(\([^)]*\))?:/ },
  { title: "Other", type: /^/ },
];

/** The commit `prepare` leads to, which holds a release's number and nothing else. */
const SETS_A_NUMBER = /^chore\(release\): \d+\.\d+\.\d+( |$)/;

/** GitHub mentions the owner of a name that stands after an `@`, unless it is code. */
const mentionNobody = (subject: string): string =>
  subject.replace(/`[^`]*`|(?<![\w`])@[\w-]([\w./*-]*[\w*-])?/g, (found) =>
    found.startsWith("`") ? found : `\`${found}\``,
  );

const LISTED_UP_TO =
  /^<!-- Lists the commits on dev up to ([0-9a-f]{40})\. -->\n*/m;

/** A release's section of CHANGELOG.md: the commits' own titles, grouped by their type. */
export const changelogSection = (
  version: string,
  date: string,
  upTo: string,
  subjects: string[],
): string => {
  let left = subjects.filter((subject) => !SETS_A_NUMBER.test(subject));
  if (left.length === 0) throw new Error("There is nothing to release");

  const lines = [
    `## ${version} - ${date}`,
    "",
    `<!-- Lists the commits on dev up to ${upTo}. -->`,
    "",
  ];
  for (const { title, type } of GROUPS) {
    const entries = left.filter((subject) => type.test(subject));
    left = left.filter((subject) => !type.test(subject));
    if (entries.length === 0) continue;
    lines.push(
      `### ${title}`,
      "",
      ...entries.map((subject) => `- ${mentionNobody(subject)}`),
      "",
    );
  }
  return lines.join("\n");
};

/** What stands under a version's heading, or nothing if the changelog lacks it. */
const sectionOf = (changelog: string, version: string): string | undefined =>
  changelog
    .split(/^## /m)
    .slice(1)
    .find((section) => section.split(/\s/, 1)[0] === version)
    ?.replace(/^.*\n/, "");

/** What a version's release page says. */
export const releaseNotes = (changelog: string, version: string): string => {
  const section = sectionOf(changelog, version);
  if (section === undefined) {
    throw new Error(`${CHANGELOG} has no section for ${version}`);
  }
  return section.replace(LISTED_UP_TO, "").trim();
};

const print = (line: string) => process.stdout.write(`${line}\n`);

const run = (command: string, ...args: string[]): string =>
  execFileSync(command, args, { encoding: "utf8" }).trim();

const currentVersion = (): string =>
  (JSON.parse(readFileSync("package.json", "utf8")) as { version: string })
    .version;

const prepare = (bump = "") => {
  const current = currentVersion();
  const version = nextVersion(current, bump);

  const upTo = run("git", "rev-parse", "HEAD");
  if (upTo !== run("git", "rev-parse", "origin/dev")) {
    throw new Error(
      "This is not origin/dev. Run `git fetch origin dev`, then start a new branch from origin/dev",
    );
  }

  // The last section says how far it lists. One written by hand does not, and a fork with no
  // release yet has none: both cover what came before the commit that set the number.
  const changelog = readFileSync(CHANGELOG, "utf8");
  const from =
    LISTED_UP_TO.exec(sectionOf(changelog, current) ?? "")?.[1] ??
    run(
      "git",
      ...["log", "-1", "--format=%H", `-S"version": "${current}"`],
      ...["--", "package.json"],
    );
  const subjects = run(
    "git",
    "log",
    "--no-merges",
    "--format=%s",
    `${from}..${upTo}`,
  )
    .split("\n")
    .filter(Boolean);
  // en-CA writes the local date as YYYY-MM-DD.
  const date = new Date().toLocaleDateString("en-CA");
  const section = changelogSection(version, date, upTo, subjects);

  run("npm", "version", version, "--no-git-tag-version", "--ignore-scripts");
  const newest = changelog.search(/^## /m);
  writeFileSync(
    CHANGELOG,
    newest === -1
      ? `${changelog.trimEnd()}\n\n${section}`
      : `${changelog.slice(0, newest)}${section}\n${changelog.slice(newest)}`,
  );
  print(
    `${current} -> ${version}. Read ${CHANGELOG}, then commit it with package.json and ` +
      `package-lock.json as "chore(release): ${version}".`,
  );
};

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; GitHub Actions sets it`);
  return value;
};

const publish = () => {
  const repo = required("GITHUB_REPOSITORY");
  const commit = required("GITHUB_SHA");
  const version = currentVersion();
  if (version === NO_RELEASE) {
    print("No release has a number yet, so there is nothing to tag.");
    return;
  }
  const tag = `v${version}`;

  const createPage = (...where: string[]) => {
    const notes = releaseNotes(readFileSync(CHANGELOG, "utf8"), version);
    run(
      "gh",
      ...["release", "create", tag, "--repo", repo, ...where],
      ...["--title", tag, "--notes", notes],
    );
    print(`Released ${tag} at ${commit}.`);
  };

  // GitHub answers with every tag that starts like this one.
  const refs = JSON.parse(
    run("gh", "api", `repos/${repo}/git/matching-refs/tags/${tag}`),
  ) as { ref: string }[];
  if (!refs.some(({ ref }) => ref === `refs/tags/${tag}`)) {
    try {
      createPage("--target", commit);
    } catch (error) {
      if (!(error instanceof Error && "status" in error)) throw error;
      throw new Error(
        `GitHub did not create ${tag}; its answer is above. If that is 403 or 404, a workflow ` +
          "may not tag this commit, because its workflow files differ from the default " +
          "branch's (ADR-0162). Push the tag yourself, then run this job again:\n\n" +
          `  git fetch origin main\n  git push origin ${commit}:refs/tags/${tag}\n`,
      );
    }
    return;
  }

  try {
    run("gh", "release", "view", tag, "--repo", repo, "--json", "url");
  } catch {
    // Pushed by hand, as above, or left by a run that stopped between the two.
    const tagged = JSON.parse(
      run("gh", "api", `repos/${repo}/commits/tags/${tag}`),
    ) as { sha: string };
    if (tagged.sha === commit) {
      createPage("--verify-tag");
      return;
    }
    throw new Error(
      `${tag} is a tag on another commit, ${tagged.sha}, and GitHub shows no release page for ` +
        "it; its answer is above. If the tag is not this project's, as in a fork that copied " +
        `the template's tags, delete it and run this job again:\n\n  git push origin --delete ${tag}\n`,
    );
  }
  print(
    `::notice::${tag} is released already: this push to main has no new number.`,
  );
};

// Run only as the entry point, so the unit test can import the functions above.
if (process.argv[1]?.endsWith(path.join("github", "release.ts"))) {
  const [command, argument] = process.argv.slice(2);
  try {
    if (command === "prepare") prepare(argument);
    else if (command === "notes") {
      print(releaseNotes(readFileSync(CHANGELOG, "utf8"), argument ?? ""));
    } else if (command === "publish") publish();
    else throw new Error("Use prepare <bump>, notes <version> or publish");
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
