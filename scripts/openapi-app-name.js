import { PACKAGE_NAME } from "./openapi-spec-path.js";

/**
 * The app's own rule for a name, `APP_NAME_PATTERN` in `src/config/app-name.ts`,
 * which a test keeps the same. It is not imported: that module resolves the
 * app's name as it loads, so a bad name would throw there first.
 */
const APP_NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

// The app would refuse the name too, as an APP_NAME the reader never set (#500).
if (!APP_NAME_PATTERN.test(PACKAGE_NAME)) {
  throw new Error(
    `The name in package.json gives the app name "${PACKAGE_NAME}", which is not a valid app name. It must match ${APP_NAME_PATTERN.source}: lowercase letters and digits, with single hyphens between them, starting with a letter. The spec always takes its name from the package, whatever APP_NAME says, so rename the package.`,
  );
}

/**
 * The committed OpenAPI spec describes the package, so the generator's app name
 * is the package name, without its scope as the app takes it, whatever the
 * shell or an `.env` says. The spec's title and its refresh cookie's name are
 * built from `APP_NAME` in `src/config/app-name.ts`, which reads it when first
 * imported.
 *
 * Import this before anything from `src/`. It used to be the import order alone
 * that decided the name: the logger pulled in `app-name.ts` before any `.env`
 * was loaded, so a fork's spec kept the upstream's title and cookie name, and
 * its gate failed as soon as `APP_NAME` was exported (audit 2026-10-05, T2).
 *
 * `scripts/bootstrap-fork.sh` renames the package and rewrites the same strings
 * in the spec, so the two agree before a fork has installed anything.
 */
process.env.APP_NAME = PACKAGE_NAME;
