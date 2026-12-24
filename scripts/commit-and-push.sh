#!/usr/bin/env bash
# Commit the given paths to master as the Actions bot and push, on top of
# whatever landed meanwhile. Does nothing if they did not change, or in a run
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
