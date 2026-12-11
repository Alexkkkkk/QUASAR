#!/usr/bin/env bash
# Установка локальной модели для self-heal слоя. Ключи не нужны и не спрашиваются.
#
#   bash scripts/selfheal/setup.sh            # Ollama + qwen2.5-coder:7b (≈4.7 GB)
#   bash scripts/selfheal/setup.sh --tiny     # qwen2.5-coder:1.5b (≈1 GB, CPU-ok)
#   bash scripts/selfheal/setup.sh --check    # ничего не ставить, только диагностика
#
# Скрипт не трогает репозиторий: он готовит модель, остальное делает
# `python3 -m scripts.selfheal.cli heal`.

set -euo pipefail

MODEL="${QUASAR_SELFHEAL_MODEL:-qwen2.5-coder:7b}"
MODE="install"

for arg in "$@"; do
  case "$arg" in
    --tiny) MODEL="qwen2.5-coder:1.5b" ;;
    --check) MODE="check" ;;
    --model=*) MODEL="${arg#--model=}" ;;
    -h|--help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "неизвестный аргумент: $arg" >&2
      exit 2
      ;;
  esac
done

log() { printf '\033[1;36m[selfheal]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[selfheal]\033[0m %s\n' "$*" >&2; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
log "репозиторий: $ROOT"
log "модель: $MODEL"

if ! command -v python3 >/dev/null 2>&1; then
  warn "python3 не найден — слой не запустится"
  exit 1
fi
log "python: $(python3 -V 2>&1)"

if [[ "$MODE" == "check" ]]; then
  python3 -m scripts.selfheal.cli doctor
  exit 0
fi

if ! command -v ollama >/dev/null 2>&1; then
  cat >&2 <<'EOF'
Ollama не установлен. Варианты без ключей:
  1) https://ollama.com/download  →  ollama serve
  2) llama.cpp:  ./llama-server -m model.gguf --port 8080
Слой работает и без модели: включаются только детерминированные фиксеры
(ruff, форматирование, гигиена текста).
EOF
  python3 -m scripts.selfheal.cli doctor || true
  exit 1
fi

if ! curl -fsS --max-time 2 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  log "запускаю ollama serve в фоне"
  setsid -f ollama serve >"${TMPDIR:-/tmp}/quasar-ollama.log" 2>&1 < /dev/null || true
  for _ in $(seq 1 20); do
    curl -fsS --max-time 1 http://127.0.0.1:11434/api/tags >/dev/null 2>&1 && break
    sleep 0.5
  done
fi

if curl -fsS --max-time 2 http://127.0.0.1:11434/api/tags | grep -q "\"$MODEL\""; then
  log "модель уже скачана"
else
  log "скачиваю $MODEL (первый раз долго, дальше из кэша)"
  ollama pull "$MODEL"
fi

log "проверка перед запуском"
python3 -m scripts.selfheal.cli doctor
log "готово: python3 -m scripts.selfheal.cli heal --profile quick"
