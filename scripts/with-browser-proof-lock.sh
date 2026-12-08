#!/usr/bin/env bash
set -euo pipefail

lock=/tmp/uva-browser-proof.lock
owner=perf2-world-startup
owner_file="$lock/owner"

if ! mkdir "$lock" 2>/dev/null; then
  echo "browser proof lock is already held at $lock" >&2
  exit 73
fi
printf '%s' "$owner" > "$owner_file"
cleanup() {
  rm -f "$owner_file"
  rmdir "$lock" 2>/dev/null || true
}
trap cleanup EXIT
"$@"
