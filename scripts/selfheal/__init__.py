"""QUASAR selfheal — локальный самовосстанавливающийся AI-слой.

Слой не требует ни одного API-ключа: источником «интеллекта» служит локальная
модель (Ollama / llama.cpp / любой CLI-бинарь), а при её отсутствии — детермини-
рованные фиксеры (ruff, prettier, пины Actions, гигиена файлов).

Модули:

* :mod:`scripts.selfheal.llm` — клиенты локальных моделей без ключей;
* :mod:`scripts.selfheal.gates` — запуск проверок и разбор отказа;
* :mod:`scripts.selfheal.fixers` — детерминированные исправления;
* :mod:`scripts.selfheal.patcher` — безопасное применение патчей и откат;
* :mod:`scripts.selfheal.loop` — цикл «проверить → починить → перепроверить»;
* :mod:`scripts.selfheal.cli` — командная строка.
"""

from __future__ import annotations

__all__ = ["__version__"]

__version__ = "1.0.0"
