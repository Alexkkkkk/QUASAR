# QUASAR_SETUP.md

# QUASAR — B5–B10 ончейн-репетиция: чек-лист оператора (TON testnet)

> ВАЖНО: seed-фраза, отправленная в чат, считается скомпрометированной.
> Не используйте её. Ниже описан путь с НОВЫМ disposable-кошельком и секретами,
> которые вы загружаете в GitHub локально, минуя чат.

## Шаг 0. Компромат-реагирование (сделать первым)
1. GitHub → Settings → Developer settings → Personal access tokens → Revoke утекший токен.
2. Создать НОВЫЙ тестнет-кошелёк (Tonkeeper тестнет / toncli / `ton-mnemonic`), фразу — только в локальный менеджер секретов.
3. Пополнить новый кошелёк с тестнет-фaucet (≥ `min_deployer_balance_ton` = 1 TON).
4. Старый скомпрометированный кошелёк — вывести средства (если есть) и пометить retired.

## Шаг 1. Секрет в GitHub Environment (локально, без чата)
```bash
gh auth login   # используйте НОВЫЙ токен; вставляйте его только в gh, не в чат
git clone https://github.com/Alexkkkkk/QUASAR.git && cd QUASAR

# Environment 'testnet' должен существовать: Settings → Environments → testnet
# (workflow deploy-modules-testnet.yml использует environment: testnet
#  и секрет WALLET_MNEMONIC — именно это имя, не MNEMONIC)

# Сохраните фразу нового кошелька в локальный файл с правами 600:
umask 077 && nano ~/.quasar_testnet_mnemonic
QUASAR_MNEMONIC_FILE=~/.quasar_testnet_mnemonic bash /path/to/setup_secret.sh
# скрипт сам создаст environment при необходимости и зальёт секрет шифрованно
```
Проверка: `gh secret list --env testnet --repo Alexkkkkk/QUASAR` → `WALLET_MNEMONIC`.

## Шаг 2. Stage A — dry-run (без ключей, без broadcast)
```bash
npm ci --no-audit --no-fund
python3 -m pip install -r requirements.txt
./scripts/setup-toolchain.sh
npm run build
npm run deployment:preflight
bash scripts/rehearsal_dryrun.sh    # или: npm run rehearsal:dry-run
```
Критерий: каждая строка PASS (или задокументированный SKIP — например
`migration:release-check`, это HUMAN-гейт). Запись dry-run сохранить
для release evidence pack.

## Шаг 3. B5–B9 — guarded broadcast через workflow
Broadcast разрешён ТОЛЬКО с ветки `main` (branch allowlist в
`scripts/check_broadcast_dispatch.py`) и только при approved governance-решении.

1. Оформить governance-решение (scope: testnet only) — запишите номер/ссылку в evidence.
2. Запуск dry-run прогона workflow (ключи не открываются):
```bash
gh workflow run deploy-modules-testnet.yml \
  --repo Alexkkkkk/QUASAR --ref main -f broadcast=false
```
3. Если dry-run зелёный — broadcast трёх модулей (QuasarMasterCore не трогается,
   у него свой guard exit 233 против повторного деплоя):
```bash
gh workflow run deploy-modules-testnet.yml \
  --repo Alexkkkkk/QUASAR --ref main \
  -f broadcast=true \
  -f owner_address=<НОВЫЙ_деплойер_адрес> \
  -f master_address=kQBZDPZVrc8XwnA3DgKFFU50Paykx9jDduNP2rfV2e7lH5ei \
  -f stateinit_time=1796515200 \
  -f min_delay=259200 \
  -f min_deployer_balance_ton=1
```
4. Собирать evidence по каждому пункту матрицы:
   - B5: tx mint → transfer → burn + сверка supply/кошелька;
   - B6: tx liquidity/swap/farm + результаты геттеров + reward-state;
   - B7: timelock queue tx → ожидание ≥ 259200 c → execute tx + proof delay;
   - B8: негативные отправки (unauthorized / bad params / insufficient balance) → ожидаемый abort/exit + trace;
   - B9: malformed / under-gas / cross-contract → bounce tx + проверка неизменности accounting.

## Шаг 4. B10 — снапшот и реконсиляция
```bash
# pre-run snapshot СНИМАЕТСЯ ДО broadcast из шага 3
npm run migration:snapshot
# после B5–B9:
python3 scripts/b10_reconciliation.py --baseline docs/migration/<snapshot>.json
```
Критерий: diff-отчёт с нулём необъяснимых дельт (unexplained deltas = 0).

## Шаг 5. Stage C — закрытие
- Приложить dry-run запись + B1–B10 evidence к release evidence pack.
- Disposable-кошелёк: вывести остаток, пометить retired в custodian register.
- Обновить TESTNET_REHEARSAL_EVIDENCE.md ссылками на tx.
- Обновить `website/deployment.json` ТОЛЬКО отдельным approved deployment decision.
- Отметить gate 8 (on-chain rehearsal) в RELEASE_GATES_STATUS.md после закрытия B5–B10.

## Защитные оговорки (fail-closed guards, уже в workflow)
- environment `testnet`: branch policy + секрет WALLET_MNEMONIC;
- allowlist broadcast-ветки: только `main`;
- проверка баланса деплойера до открытия ключа;
- per-module assertion «аккаунта ещё не существует» в Tolk-скриптах;
- QuasarMasterCore отсутствует в модуле-workflow сознательно.

---

# Приложение 1. Заготовка: `setup_secret.sh`

```bash
#!/usr/bin/env bash
# QUASAR — add the deployer mnemonic as a GitHub Environment secret (testnet).
#
# SAFETY RULES:
#   * The mnemonic is read INTERACTIVELY (hidden input) or from an env var.
#     It is NEVER passed as a command-line argument (argv leaks into `ps`).
#   * This script never prints the secret and never writes it to disk.
#
# Usage:
#   ./setup_secret.sh                      # interactive prompt
#   QUASAR_MNEMONIC_FILE=~/.mnemonic ./setup_secret.sh   # from a local file (chmod 600)
#
# Requires: gh CLI, authenticated with an account that has admin on the repo,
# and the `testnet` environment already created in repo Settings -> Environments.

set -euo pipefail

REPO="${REPO:-Alexkkkkk/QUASAR}"
ENV_NAME="${ENV_NAME:-testnet}"
SECRET_NAME="${SECRET_NAME:-WALLET_MNEMONIC}"

command -v gh >/dev/null 2>&1 || { echo "ERROR: gh CLI not installed (https://cli.github.com)"; exit 1; }

echo "Repo:      $REPO"
echo "Env:       $ENV_NAME"
echo "Secret:    $SECRET_NAME"

# Make sure the environment exists (creating it is idempotent).
gh api -X PUT "repos/$REPO/environments/$ENV_NAME" >/dev/null 2>&1 || true

SECRET_VALUE=""
if [[ -n "${QUASAR_MNEMONIC_FILE:-}" ]]; then
  [[ -f "$QUASAR_MNEMONIC_FILE" ]] || { echo "ERROR: file not found: $QUASAR_MNEMONIC_FILE"; exit 1; }
  perms=$(stat -c '%a' "$QUASAR_MNEMONIC_FILE")
  [[ "$perms" =~ ^[0-6]00$ ]] || {
    echo "WARNING: $QUASAR_MNEMONIC_FILE is world/group readable. Fix: chmod 600 $QUASAR_MNEMONIC_FILE"
    exit 1;
  }
  SECRET_VALUE="$(cat "$QUASAR_MNEMONIC_FILE")"
else
  echo "Enter the wallet mnemonic (24 words, hidden input):"
  read -rs SECRET_VALUE
  echo
fi

# Basic sanity: TON mnemonics are whitespace-separated words.
WORD_COUNT=$(echo "$SECRET_VALUE" | wc -w)
if [[ "$WORD_COUNT" -lt 12 ]]; then
  echo "ERROR: mnemonic looks too short ($WORD_COUNT words). Aborting, nothing was uploaded."
  exit 1
fi

# gh secret set reads the value from stdin; it is encrypted client-side
# with the repo public key before upload and never appears in argv.
printf '%s' "$SECRET_VALUE" | gh secret set "$SECRET_NAME" --env "$ENV_NAME" --repo "$REPO"

echo "OK: secret '$SECRET_NAME' uploaded to environment '$ENV_NAME' of $REPO."
echo "Next: run the guarded workflow deploy-modules-testnet.yml from branch main."
```

---

# Приложение 2. Заготовка: `wallets.toml.template`

```toml
# QUASAR wallet profile template (local, disposable testnet deployer).
#
# The guarded workflow generates this file itself inside Actions
# (see "Configure broadcast wallet profile" in deploy-modules-testnet.yml).
# Copy it to tolk/wallets.toml ONLY if you run module deploy scripts locally,
# and ONLY with a disposable faucet-funded testnet wallet.
#
#   cp wallets.toml.template ../tolk/wallets.toml
#
# The mnemonic itself is taken from the environment variable WALLET_MNEMONIC
# (keys = { mnemonic-env = "WALLET_MNEMONIC" }); it is never stored in this file.

[wallets.quasar-testnet-deployer]
kind = "v4r2"
workchain = 0
keys = { mnemonic-env = "WALLET_MNEMONIC" }
```

---

# Приложение 3. Заготовка: `.gitignore`

```gitignore
.env
*.secret
*.mnemonic
*mnemonic*
keystore*
*.pem
*.key
wallets.toml
```

---

## Как запушить этот файл на GitHub (нужен НОВЫЙ токен, не утекший)

```bash
cd QUASAR   # клон репозитория
git add QUASAR_SETUP.md
git commit -m "docs: operator setup — secret + B5-B10 rehearsal checklist"
git push origin main
```

Или для отдельного репо с заготовками:

```bash
git init && git add QUASAR_SETUP.md && git commit -m "QUASAR setup"
gh repo create QUASAR-rehearsal --private --source . --push
```

## Ссылки
- Матрица сценариев B1–B10: https://github.com/Alexkkkkk/QUASAR/blob/main/docs/REHEARSAL_SCENARIO_MATRIX.md
- Runbook репетиции: https://github.com/Alexkkkkk/QUASAR/blob/main/docs/TESTNET_REHEARSAL_RUNBOOK.md
- Статус релизных гейтов: https://github.com/Alexkkkkk/QUASAR/blob/main/docs/RELEASE_GATES_STATUS.md
- Evidence репетиции: https://github.com/Alexkkkkk/QUASAR/blob/main/docs/TESTNET_REHEARSAL_EVIDENCE.md
- Модульный deploy-workflow: https://github.com/Alexkkkkk/QUASAR/blob/main/.github/workflows/deploy-modules-testnet.yml
