#!/usr/bin/env bash
# QUASAR Stage B helper — B10 pre-run snapshot и compare на коммите 15af814c.
# Секреты НЕ хранятся в этом файле: подставьте их через окружение или secret manager.
# Перед запуском: keys are compromised if pasted in chats — rotate first (см. Фазу 0).
set -euo pipefail

# --- Проверка окружения (fail-closed, как требует scripts/b10_reconciliation.py) ---
for var in TONCENTER_API_KEY MASTER_ADDRESS QSR_WALLET_ADDRESS DEFI_ADDRESS TIMELOCK_ADDRESS; do
  if [ -z "${!var:-}" ]; then
    echo "ERROR: переменная $var не задана. Экспортируйте её и перезапустите." >&2
    exit 2
  fi
done

echo "== Шаг 1: pre-run snapshot (B10 capture) =="
mkdir -p artifacts
python3 scripts/b10_reconciliation.py capture --out artifacts/b10-pre.json
sha256sum artifacts/b10-pre.json | tee artifacts/b10-pre.sha256

echo "== Шаг 2 (после B5–B9): compare =="
if [ "${1:-}" = "compare" ]; then
  python3 scripts/b10_reconciliation.py compare --baseline artifacts/b10-pre.json
fi
echo "Готово. Сохраните b10-pre.json, b10-pre.sha256 и вывод compare в evidence-пак."
