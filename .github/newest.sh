#!/usr/bin/env bash
# Stops a run whose commit is no longer the newest one of its branch: it would sign, upload
# or put online what is out of date. Also when it is started again much later.
set -euo pipefail

newest=$(git ls-remote "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" "$GITHUB_REF" | cut -f1)
if [ "$newest" != "$GITHUB_SHA" ]; then
  echo "::error::$GITHUB_REF_NAME has moved on. The run of its newest commit publishes this one too."
  exit 1
fi
