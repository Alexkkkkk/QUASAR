# QUASAR self-heal — слой, который сам доводит код до зелёного

Документ описывает `scripts/selfheal/` — локальный самовосстанавливающийся слой.
Он запускает проверки репозитория, перехватывает реальные падения, правит код и
перепроверяет до тех пор, пока набор проверок не станет зелёным — либо откатывает
правки, если улучшения нет.

**Ключи не нужны.** Слой не читает `*_API_KEY`, не отправляет заголовок
`Authorization` и не обращается к внешним API. «Интеллект» — это локальная модель
(Ollama / llama.cpp / CLI-бинарь) на loopback. Если модели нет, остаются
детерминированные фиксеры, и слой продолжает работать.

---

## 1. Как это работает

Один раунд — четыре шага:

| Шаг | Что происходит | Кто исполняет |
| --- | --- | --- |
| Наблюдение | Прогон гейтов профиля, разбор вывода в строки-улики | `scripts/selfheal/gates.py` |
| Детерминированный ремонт | `ruff --fix`, `ruff format`, хвостовые пробелы/CRLF, JSON-нормализация | `scripts/selfheal/fixers.py` |
| LLM-ремонт | Модель получает гейт + вывод + затронутые файлы, возвращает полные файлы | `scripts/selfheal/llm.py` + `patcher.py` |
| Верификация | Гейты перезапускаются; правка принимается только если красных стало меньше | `scripts/selfheal/loop.py` |

Цикл останавливается, когда всё зелёное, когда число падений перестало
уменьшаться, когда исчерпан `--max-rounds` или когда сторож `watch` вышел по
времени. Любая правка, не улучшившая состояние, откатывается к снапшоту
`.selfheal/backup/` — дерево после прогона всегда рабочее.

## 2. Быстрый старт

```bash
# 1. Диагностика: какая локальная модель видна и какие гейты доступны
python3 -m scripts.selfheal.cli doctor

# 2. Подготовка модели (ключи не спрашиваются)
bash scripts/selfheal/setup.sh            # Ollama + qwen2.5-coder:7b
bash scripts/selfheal/setup.sh --tiny     # 1.5b, для CPU без GPU
bash scripts/selfheal/setup.sh --check    # только диагностика

# 3. Один прогон проверок без правок
python3 -m scripts.selfheal.cli gates --profile quick

# 4. Починка до зелёного
python3 -m scripts.selfheal.cli heal --profile quick --max-rounds 5

# 5. Сторож: повторять, пока не позеленеет или пока не истекут минуты
python3 -m scripts.selfheal.cli watch --interval 60 --minutes 30
```

Профили:

* `quick` — `python3 -m unittest discover -s tests`, `ruff check`, `ruff format --check`.
  Секунды, без сети, без `npm ci`.
* `full` — плюс `tsc --noEmit`, ts-тесты и `security_check.ts`; включаются только
  при наличии `node_modules`, иначе помечаются `skipped` и не считаются падением.

## 3. Модель без ключей

| Бэкенд | Адрес | Как включить |
| --- | --- | --- |
| `ollama` | `http://127.0.0.1:11434` | `ollama serve`, затем `ollama pull qwen2.5-coder:7b` |
| `llamacpp` | `http://127.0.0.1:8080/v1` | `./llama-server -m model.gguf --port 8080` |
| `cli` | локальный бинарь | `QUASAR_SELFHEAL_CLI="ollama run"`, промпт в stdin |
| `none` | — | `QUASAR_SELFHEAL_BACKEND=none` — только детерминированные фиксеры |

Переменные окружения: `QUASAR_SELFHEAL_BACKEND`, `QUASAR_SELFHEAL_MODEL`,
`QUASAR_SELFHEAL_ENDPOINT`, `QUASAR_SELFHEAL_CLI`.

**Политика адреса:** `QUASAR_SELFHEAL_ENDPOINT` допускает только loopback
(`127.0.0.1`, `localhost`, `::1`). Внешний адрес отклоняется с кодом 2 — слой
не умеет уходить в облако даже по ошибке конфигурации.

## 4. Что модели запрещено менять

`scripts/selfheal/fixers.py:is_protected` повторяет список из `AGENTS.md` §3 и
отклоняет правку **до** записи на диск:

- `tolk/contracts/**`, `tolk/Acton.toml` (изменение меняет code hash и адреса);
- `.github/**`, корневые `package.json` / `package-lock.json`;
- `scripts/deploy*`, `scripts/security_check.ts`, `scripts/check_deployment.ts`,
  `scripts/hub_audit.ts`, `scripts/sync_action_pins.ts`;
- `docs/ai/**`, `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`;
- любые `.env*` кроме `.env.example`, `*.lock.json`, `build-hashes.json`,
  `deployment.json`;
- абсолютные пути, `..`-выходы и нетекстовые файлы.

Формат ответа модели — только файловые блоки, никакого исполнения текста:

```
<<<FILE scripts/example.py>>>
<полное содержимое>
<<<END>>>
```

Всё, что не разобралось в этот формат, не применяется и попадает в отчёт как
`rejected` с причиной.

## 5. Отчёт

Каждый прогон пишет `.selfheal/report.json` и `.selfheal/report.md`:

```
| раунд | падало до | падало после | принят | действие |
| 1 | ruff-format | — | да | whitespace-hygiene |
```

`.selfheal/` — локальный артефакт прогона и в git не попадает.

## 6. Тесты слоя

```bash
python3 -m unittest tests.test_selfheal -v
```

Покрыто: разбор и отклонение патчей, защищённые пути, идемпотентность фиксеров,
снапшот и откат, loopback-политика модели, `skipped` как не-падение, полный цикл
«красное → зелёное» и цикл «без прогресса → откат». Все тесты офлайновые,
`LocalLLM(backend="none")` гарантирует, что сеть не используется.

## 7. Границы

Слой правит **локальное рабочее дерево**. Публикация результата остаётся за
человеком или за существующей автоматизацией: ветка `selfheal/<тема>` и draft PR
по правилам `AGENTS.md` §1. Deploy, on-chain действия, merge и работу с секретами
слой не выполняет и не пытается выполнять.
