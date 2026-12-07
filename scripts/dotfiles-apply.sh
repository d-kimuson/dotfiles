#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

chezmoi apply --no-tty --keep-going

# shellcheck disable=SC1091
source "${REPO_ROOT}/shell/envrc.sh"
home-manager switch

node "${REPO_ROOT}/internal/src/cli.ts" pi-agent deliver
node "${REPO_ROOT}/internal/src/cli.ts" merge-config
node "${REPO_ROOT}/internal/src/cli.ts" keybindings deliver
node "${REPO_ROOT}/agents-harness/.agents/scripts/ah.ts" commands deliver
