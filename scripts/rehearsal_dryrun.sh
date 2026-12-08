#!/usr/bin/env bash
# Disposable testnet rehearsal — DRY-RUN DRIVER ONLY. Never broadcasts.
# Runs every read-only gate in sequence and prints a PASS/FAIL/SKIP record.
# Real on-chain rehearsal steps are marked HUMAN in docs/TESTNET_REHEARSAL_RUNBOOK.md.
set -uo pipefail
cd "$(dirname "$0")/.."

declare -a NAMES=() CODES=()
record() { NAMES+=("$1"); CODES+=("$2"); }

run() { # name, command...
  local name="$1"; shift
  echo "=== [rehearsal] $name"
  if "$@"; then record "$name" PASS; else record "$name" FAIL; fi
}

maybe() { # name, npm-script (skip if undefined)
  local name="$1" script="$2"
  if node -e "process.exit(require('./package.json').scripts['$script']?0:1)"; then
    run "$name" npm run -s "$script"
  else
    echo "=== [rehearsal] $name — SKIP (script '$script' not defined)"
    record "$name" SKIP
  fi
}

# 1..5 deterministic, no signing, no network broadcast
maybe "security:check"            "security:check"
maybe "build (Tolk sync)"          "build"
maybe "abi:verify"                 "abi:verify"
maybe "abi:dapp"                   "abi:dapp"
maybe "deployment:check"           "deployment:check"
maybe "deployment:dry-run"         "deployment:dry-run"
maybe "migration:test"             "migration:test"
# migration:release-check consumes the signed release-evidence pack and fails
# closed without approvals — it is a HUMAN gate, so it only runs when the pack
# exists at docs/migration/release-evidence.json (see MIGRATION_SNAPSHOT_TOOL.md).
if [ -f docs/migration/release-evidence.json ]; then
  maybe "migration:release-check" "migration:release-check -- docs/migration/release-evidence.json"
else
  echo "=== [rehearsal] migration:release-check — SKIP (requires release evidence pack with approvals; HUMAN gate)"
  record "migration:release-check" SKIP
fi
maybe "testnet:smoke (read-only)"  "testnet:smoke"
maybe "full local test suite"      "test"

echo
echo "================ REHEARSAL DRY-RUN RECORD ================"
fails=0
for i in "${!NAMES[@]}"; do
  printf '%-34s %s\n' "${NAMES[$i]}" "${CODES[$i]}"
  [ "${CODES[$i]}" = "FAIL" ] && fails=$((fails+1))
done
echo "=========================================================="
echo "Human-required on-chain steps are NOT executed here:"
echo "  deploy broadcast, bounce messages, reject-path txs, wallet reconciliation."
echo "See docs/TESTNET_REHEARSAL_RUNBOOK.md section 'On-chain stage (manual)'."
if [ "$fails" -gt 0 ]; then echo "[rehearsal] RESULT: FAIL ($fails step(s) failed)"; exit 1; fi
echo "[rehearsal] RESULT: OK (all executable dry-run gates passed)"
