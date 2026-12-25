#!/usr/bin/env sh
# Run one CPU/RAM-heavy command at a time per machine, across all worktrees:
#   scripts/heavy.sh <command> [arguments]
# Nested calls run directly. Without flock (Git Bash, macOS) nothing is locked.
set -e

[ "$#" -gt 0 ] || { echo "usage: scripts/heavy.sh <command> [arguments]" >&2; exit 2; }

lock="${FITTRACK_HEAVY_LOCK:-/tmp/fittrack-heavy-$(id -u).lock}"
if [ "${FITTRACK_HEAVY_LOCK_HELD:-}" = "$lock" ] || ! command -v flock >/dev/null 2>&1; then
  exec "$@"
fi

FITTRACK_HEAVY_LOCK_HELD="$lock"
export FITTRACK_HEAVY_LOCK_HELD
# --close: a background process left by the command must not keep the lock.
if ! flock --nonblock "$lock" true; then
  echo "heavy: waiting for another FitTrack check on this machine ($lock)" >&2
fi
exec flock --close "$lock" "$@"
