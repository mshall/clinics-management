#!/usr/bin/env bash
# Point this repo at tracked hooks in .githooks/.
# pre-push skips local ci:test by default (GitHub Actions owns CI).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
chmod +x .githooks/pre-push
git config core.hooksPath .githooks
echo "Git hooks installed: core.hooksPath=.githooks"
echo "pre-push: skips local ci:test by default (GitHub Actions is the gate)."
echo "Optional local gate: FORCE_LOCAL_CI_TEST=1 git push"
