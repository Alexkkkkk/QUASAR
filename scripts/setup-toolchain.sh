#!/usr/bin/env bash
#
# QUASAR toolchain bootstrap.
#
# Installs the Acton CLI version pinned in tolk/Acton.toml ([toolchain] acton),
# then materializes the pinned standard library via `npm run acton:init`.
#
# Usage:
#   ./scripts/setup-toolchain.sh          # install + init stdlib
#   ./scripts/setup-toolchain.sh --check  # only verify the installed version
#
# The installer itself is downloaded from the official Acton release channel:
#   https://github.com/ton-blockchain/acton/releases

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Validate the complete project toolchain before installing or running Acton.
# package.json is the source of truth for the npm version; .nvmrc documents
# the preferred Node major while package.json also permits the next LTS line.
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "error: Node.js and npm are required; see .nvmrc and package.json" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
case "$NODE_MAJOR" in
  22|24) ;;
  *) echo "error: Node.js 22 or 24 required; found $(node --version)" >&2; exit 1 ;;
esac
EXPECTED_NPM="$(node -p "JSON.parse(require('node:fs').readFileSync('package.json','utf8')).packageManager.split('@').at(-1)")"
INSTALLED_NPM="$(npm --version)"
if [[ "$INSTALLED_NPM" != "$EXPECTED_NPM" ]]; then
  if [[ "${1:-}" == "--check" ]]; then
    echo "error: npm $EXPECTED_NPM required by package.json; found $INSTALLED_NPM" >&2
    exit 1
  fi
  echo "== installing pinned npm $EXPECTED_NPM (found: $INSTALLED_NPM)"
  npm install --global "npm@$EXPECTED_NPM" --no-audit --no-fund
  hash -r
  INSTALLED_NPM="$(npm --version)"
  if [[ "$INSTALLED_NPM" != "$EXPECTED_NPM" ]]; then
    echo "error: npm $EXPECTED_NPM required by package.json; found $INSTALLED_NPM" >&2
    exit 1
  fi
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "error: Python 3.11+ is required" >&2
  exit 1
fi
python3 - <<'PY'
import sys
if sys.version_info < (3, 11):
    raise SystemExit(f"error: Python 3.11+ required; found {sys.version.split()[0]}")
print(f"python {sys.version.split()[0]} OK")
PY
echo "node $(node --version) / npm $INSTALLED_NPM OK"

PINNED="$(python3 - <<'PY'
import tomllib
with open("tolk/Acton.toml", "rb") as f:
    data = tomllib.load(f)
print(data["toolchain"]["acton"])
PY
)"

if command -v acton >/dev/null 2>&1; then
  INSTALLED="$(acton --version | awk '{print $2}')"
else
  INSTALLED=""
fi

if [[ "${1:-}" == "--check" ]]; then
  if [[ -z "$INSTALLED" ]]; then
    echo "error: acton is not installed; expected $PINNED" >&2
    exit 1
  fi
  if [[ "$INSTALLED" != "$PINNED" ]]; then
    echo "error: acton $INSTALLED is installed; expected $PINNED" >&2
    exit 1
  fi
  echo "acton $INSTALLED matches pinned $PINNED"
  exit 0
fi

if [[ "$INSTALLED" != "$PINNED" ]]; then
  echo "== installing acton $PINNED (found: ${INSTALLED:-none})"
  # Download the installer from the pinned tag, not from `latest`: the latest
  # channel tracks trunk and would install a version that the check below
  # immediately rejects.
  INSTALLER="$(mktemp)"
  PINNED_URL="https://github.com/ton-blockchain/acton/releases/download/v${PINNED}/acton-installer.sh"
  if ! curl -fsSL "$PINNED_URL" -o "$INSTALLER"; then
    rm -f "$INSTALLER"
    echo "error: official Acton v$PINNED installer asset is unavailable." >&2
    echo "Refusing to install the moving latest channel because it may not match tolk/Acton.toml." >&2
    echo "Install the exact pinned release from https://github.com/ton-blockchain/acton/releases/tag/v$PINNED and rerun this script." >&2
    exit 1
  fi
  if ! sh "$INSTALLER"; then
    rm -f "$INSTALLER"
    echo "error: official Acton v$PINNED installer failed" >&2
    exit 1
  fi
  rm -f "$INSTALLER"
  # The installer writes to $HOME/.acton/bin; make it visible to this shell.
  export PATH="$HOME/.acton/bin:$PATH"
fi

INSTALLED="$(acton --version | awk '{print $2}')"
if [[ "$INSTALLED" != "$PINNED" ]]; then
  echo "error: acton $INSTALLED is installed; expected $PINNED" >&2
  exit 1
fi
echo "== acton $INSTALLED OK"

if [[ ! -f "$HOME/.acton/bin/env" ]]; then
  echo "error: $HOME/.acton/bin/env not found after install" >&2
  exit 1
fi
# shellcheck disable=SC1091
source "$HOME/.acton/bin/env"

echo "== initializing pinned Acton standard library"
npm run acton:init

echo "== toolchain ready: run 'source \$HOME/.acton/bin/env' in new shells"
