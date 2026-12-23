#!/usr/bin/env bash
# Edit a JSON file in place with jq. The file is only written if jq succeeds.
#   jq-in-place.sh FILE [jq args ...] FILTER
set -euo pipefail

file=$1
shift
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
jq "$@" "$file" > "$tmp"
cat "$tmp" > "$file"
