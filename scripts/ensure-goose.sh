#!/usr/bin/env bash
set -euo pipefail

version=v3.24.3

matches_pin() {
  local actual
  actual="$(goose --version 2>&1)" && [[ "$actual" == "goose version: $version" ]]
}

# A cache hit (including a fallback restore) does not verify the binary.
if ! matches_pin; then
  go install "github.com/pressly/goose/v3/cmd/goose@$version"
  hash -r
fi

if ! matches_pin; then
  echo "Expected Goose $version on PATH after installation." >&2
  exit 1
fi
