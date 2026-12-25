#!/usr/bin/env bash
# Commit the given paths to master as the Actions bot, push on top of whatever
# landed meanwhile, and start the site deploy, which a push made with the
# workflow token does not. Gives the step output committed=true once pushed,
# so a failure after that is not taken for nothing saved. Does nothing if they did not change, or in a run
# started from another branch, whose commits would go along. Needs
# GH_TOKEN, so jobs can check out without leaving a token on disk.
#   commit-and-push.sh MESSAGE_FILE PATH ...
set -euo pipefail

message=$1
shift
if [[ "$(git branch --show-current)" != master ]]; then
  echo "Not on master: nothing committed"
  exit 0
fi
git add -- "$@"
if git diff --cached --quiet; then
  echo "Nothing to commit"
  exit 0
fi
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git commit -F "$message"
gh auth setup-git
git pull --rebase --autostash origin master
git push origin HEAD:master
echo "committed=true" >> "${GITHUB_OUTPUT:-/dev/null}"
gh api "repos/$GITHUB_REPOSITORY/dispatches" -f event_type=build
