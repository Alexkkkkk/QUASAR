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
    echo "warning: no installer asset for v$PINNED, falling back to the latest channel" >&2
    curl -LsSf https://github.com/ton-blockchain/acton/releases/latest/download/acton-installer.sh -o "$INSTALLER"
  fi
  sh "$INSTALLER"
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
