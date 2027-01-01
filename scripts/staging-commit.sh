#!/usr/bin/env bash
# staging-commit.sh: print the commit staging must be running before HEAD, a commit of
# main, may reach production (#316, ADR-0161).
#
# A release merges staging into main, and the merge is a new commit that staging never
# ran. So the two are compared by what they hold: main must have exactly the files of
# staging's newest commit, and staging must be running that commit, which the smoke suite
# checks next. If the files differ, staging has moved on since the release, or main holds
# a change of its own. Neither was tested on staging, so this fails.
set -euo pipefail

git fetch --quiet --depth=1 origin refs/heads/staging
staging="$(git rev-parse FETCH_HEAD)"

if [ "$(git rev-parse 'HEAD^{tree}')" != "$(git rev-parse "$staging^{tree}")" ]; then
  {
    echo "[staging-commit] main does not hold what staging runs ($staging)."
    echo "Release staging's newest commit, or take main's own change through dev. They differ in:"
    git diff --name-only HEAD "$staging"
  } >&2
  exit 1
fi

echo "$staging"
