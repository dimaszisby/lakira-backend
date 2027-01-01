# Changelog

What each numbered release into `main` added, newest first. `npm run release:prepare` writes a section from the titles of the
commits on `dev`, and the release page on GitHub shows the same text. The numbers are
[Semantic Versioning](https://semver.org): below 1.0.0, a new middle number may change how something works.

The steps are in [Release to `main`](docs/how-to/ci-cd/release-to-main.md).

## 0.1.0 - 2027-01-01

The first numbered release. It holds everything built since January 2025:

- **Accounts:** sign-up with email verification, sign-in with sessions that can be listed and ended, and password reset.
- **Organizations:** members with roles, invites, switching between organizations and leaving one.
- **Metrics:** categories, settings with a goal, logs with their statistics, and charts.
- **Running it:** rate limits and login lockout, background jobs, and logs, errors, traces and metrics for whoever operates it.
- **Starting an app from it:** one command renames a copy of this project, and another removes its example.
