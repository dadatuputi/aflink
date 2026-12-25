#!/usr/bin/env bash
# Commit the given paths to master as the Actions bot and push on top of
# whatever landed meanwhile. The push uses DEPLOY_KEY, the one key allowed past
# master's required checks, and starts the site deploy like any other push.
# Gives the step output committed=true once pushed, so a failure after that is
# not taken for nothing saved. Does nothing if the paths did not change, or in a
# run started from another branch, whose commits would go along.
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
git pull --rebase --autostash origin master

# The key stays in memory; GitHub's own host keys come over HTTPS
eval "$(ssh-agent -s)" > /dev/null
known_hosts=$(mktemp)
trap 'ssh-agent -k > /dev/null; rm -f "$known_hosts"' EXIT
ssh-add -q - <<< "$DEPLOY_KEY"
curl -fsS --retry 3 https://api.github.com/meta | jq -r '.ssh_keys[] | "github.com \(.)"' > "$known_hosts"
export GIT_SSH_COMMAND="ssh -o UserKnownHostsFile=$known_hosts -o StrictHostKeyChecking=yes"
git push "git@github.com:$GITHUB_REPOSITORY.git" HEAD:master
echo "committed=true" >> "${GITHUB_OUTPUT:-/dev/null}"
