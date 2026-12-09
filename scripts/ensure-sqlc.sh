#!/usr/bin/env bash
set -euo pipefail

version=v1.29.0

matches_pin() {
  local actual
  actual="$(sqlc version 2>&1)" && [[ "$actual" == "$version" ]]
}

# A cache hit (including a fallback restore) does not verify the binary.
if ! matches_pin; then
  go install "github.com/sqlc-dev/sqlc/cmd/sqlc@$version"
  hash -r
fi

if ! matches_pin; then
  echo "Expected sqlc $version on PATH after installation." >&2
  exit 1
fi
