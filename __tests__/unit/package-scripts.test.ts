import fs from "fs";
import path from "path";

/**
 * Issue #272, ADR-0090. `start:staging` migrated and then started the server,
 * with `--migrations-path` on `node dist/server.js` instead of sequelize-cli, so
 * the migrations looked for a `migrations/` folder that does not exist and
 * staging could not start. Migrations are run by CI before a deploy, never by a
 * process that starts the app, and a migrate command carries both of its flags.
 */
const ROOT = path.resolve(__dirname, "../..");
const { scripts, scarfSettings } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"),
) as {
  scripts: Record<string, string>;
  scarfSettings?: { enabled?: boolean };
};

/** Each command a script chains with `&&`, `||` or `;`. */
const commands = (script: string) =>
  script.split(/&&|\|\||;/).map((command) => command.trim());

describe("package.json scripts (#272, ADR-0090)", () => {
  it("no script that starts the server or the worker runs migrations", () => {
    const starters = Object.entries(scripts).filter(([name]) =>
      /^(start|worker)(:|$)/.test(name),
    );

    expect(starters.length).toBeGreaterThan(0);
    expect(
      starters
        .filter(([, script]) => script.includes("sequelize-cli"))
        .map(([name]) => name),
    ).toEqual([]);
  });

  // #241, ADR-0149: started any other way, the app runs with no traces and no metrics.
  // The whole command is checked, so nothing wraps it: `dev` ran tsx's watcher inside
  // nodemon's (#504, ADR-0151).
  it("every script that starts the server or the worker runs it directly, with the preload first", () => {
    const starters = Object.entries(scripts).filter(([, script]) =>
      /(?:dist|src)\/(?:server|worker)\.(?:js|ts)/.test(script),
    );

    expect(starters.map(([name]) => name).sort()).toEqual([
      "dev",
      "start",
      "start:staging",
      "start:test",
      "worker",
      "worker:dev",
    ]);
    for (const [name, script] of starters) {
      expect({ name, script }).toEqual({
        name,
        script: expect.stringMatching(
          /^(?:[A-Z_]+=\w+ )+(?:node --import \.\/dist\/instrument\.js dist\/\w+\.js|tsx watch (?:--include \S+ )*--import \.\/src\/instrument\.ts \.\/src\/\w+\.ts)$/,
        ),
      });
    }
  });

  // The server reads both as it starts and imports neither: its name, and the aliases
  // tsx resolves `@/` with. tsx watches only what is imported, or named here.
  it("the development server restarts when package.json or tsconfig.json changes", () => {
    expect(scripts.dev).toContain("--include ./package.json ");
    expect(scripts.dev).toContain("--include ./tsconfig.json ");
  });

  it("every migrate command passes its config and its migrations folder to sequelize-cli", () => {
    const migrateCommands = Object.entries(scripts).flatMap(([name, script]) =>
      commands(script)
        .filter((command) => /sequelize-cli db:migrate/.test(command))
        .map((command) => ({ name, command })),
    );

    expect(migrateCommands.length).toBeGreaterThan(0);
    expect(
      migrateCommands
        .filter(
          ({ command }) =>
            !command.includes("--config src/config/config.cjs") ||
            !command.includes("--migrations-path src/migrations"),
        )
        .map(({ name }) => name),
    ).toEqual([]);
  });
});

// #510, finding SEC-20261226-013. `@scarf/scarf` comes with swagger-ui-express, and its install
// script told a third party the platform and a hash of this project's name.
it("package.json turns Scarf's report off", () => {
  expect(scarfSettings).toEqual({ enabled: false });
});
