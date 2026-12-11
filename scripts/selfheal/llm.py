"""Клиенты локальных моделей для self-heal слоя — без API-ключей.

Поддерживаемые площадки:

* ``ollama`` — HTTP ``/api/chat`` на ``127.0.0.1:11434``;
* ``llamacpp`` — OpenAI-совместимый ``/v1/chat/completions`` на ``127.0.0.1:8080``;
* ``cli`` — любой локальный бинарь (``ollama run <model>``, ``llama-cli``); промпт
  подаётся в stdin;
* ``none`` — модель отключена, работают только детерминированные фиксеры.

Ключевые свойства:

1. Ни один запрос не несёт заголовок ``Authorization`` и не читает переменные
   вида ``*_API_KEY``: авторизация просто не нужна.
2. Разрешён только loopback-хост. Если в ``QUASAR_SELFHEAL_ENDPOINT`` указан
   внешний адрес, клиент отказывается стартовать, а не уходит в облако.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass

OLLAMA_ENDPOINT = "http://127.0.0.1:11434"
LLAMACPP_ENDPOINT = "http://127.0.0.1:8080"
PROBE_TIMEOUT = 1.5
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
ENV_BACKEND = "QUASAR_SELFHEAL_BACKEND"
ENV_MODEL = "QUASAR_SELFHEAL_MODEL"
ENV_ENDPOINT = "QUASAR_SELFHEAL_ENDPOINT"
ENV_CLI = "QUASAR_SELFHEAL_CLI"


class LLMUnavailable(RuntimeError):
    """Локальная модель недоступна — слой переходит в детерминированный режим."""


class LLMPolicyViolation(RuntimeError):
    """Запрошен недопустимый (не loopback) адрес модели."""


@dataclass(frozen=True)
class ModelInfo:
    backend: str
    model: str
    endpoint: str
    context_note: str = ""

    def as_dict(self) -> dict[str, str]:
        return asdict(self)


def is_loopback(endpoint: str) -> bool:
    """True, если адрес указывает на локальную машину."""
    try:
        host = urllib.parse.urlparse(endpoint).hostname
    except ValueError:
        return False
    return bool(host) and host in LOOPBACK_HOSTS


def _post_json(url: str, payload: dict, timeout: float) -> dict:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def _get_json(url: str, timeout: float) -> dict:
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


class LocalLLM:
    """Единая точка доступа к локальной модели.

    ``backend="auto"`` пробует Ollama, затем llama.cpp, затем CLI.
    """

    def __init__(
        self,
        backend: str | None = None,
        model: str | None = None,
        endpoint: str | None = None,
        timeout: float = 180.0,
        cli_command: str | None = None,
    ) -> None:
        self.backend = (backend or os.environ.get(ENV_BACKEND) or "auto").lower()
        self.requested_model = model or os.environ.get(ENV_MODEL)
        self.requested_endpoint = endpoint or os.environ.get(ENV_ENDPOINT)
        self.cli_command = cli_command or os.environ.get(ENV_CLI)
        self.timeout = timeout
        self.info: ModelInfo | None = None
        self.last_error = ""

    # ------------------------------------------------------------------ probe

    def probe(self) -> ModelInfo | None:
        """Проверить доступность модели. Не бросает исключений."""
        if self.backend == "none":
            self.last_error = "backend=disabled"
            return None
        for candidate in self._probe_order():
            try:
                info = candidate()
            except (LLMUnavailable, LLMPolicyViolation) as exc:
                self.last_error = str(exc)
                continue
            except (urllib.error.URLError, OSError, ValueError, KeyError) as exc:
                self.last_error = f"{type(exc).__name__}: {exc}"
                continue
            if info is not None:
                self.info = info
                return info
        return None

    def _probe_order(self) -> list:
        order = []
        if self.backend in {"auto", "ollama"}:
            order.append(self._probe_ollama)
        if self.backend in {"auto", "llamacpp", "llama.cpp"}:
            order.append(self._probe_llamacpp)
        if self.backend in {"auto", "cli"}:
            order.append(self._probe_cli)
        return order

    def _endpoint(self, default: str) -> str:
        endpoint = self.requested_endpoint or default
        if not is_loopback(endpoint):
            raise LLMPolicyViolation(f"endpoint {endpoint} не является loopback")
        return endpoint.rstrip("/")

    def _probe_ollama(self) -> ModelInfo | None:
        endpoint = self._endpoint(OLLAMA_ENDPOINT)
        payload = _get_json(f"{endpoint}/api/tags", PROBE_TIMEOUT)
        names = [str(item.get("name", "")) for item in payload.get("models", [])]
        names = [name for name in names if name]
        if not names:
            raise LLMUnavailable("Ollama запущен, но моделей нет: `ollama pull qwen2.5-coder`")
        model = self.requested_model if self.requested_model in names else names[0]
        return ModelInfo("ollama", model, endpoint, "локальный демон, ключ не нужен")

    def _probe_llamacpp(self) -> ModelInfo | None:
        endpoint = self._endpoint(LLAMACPP_ENDPOINT)
        payload = _get_json(f"{endpoint}/v1/models", PROBE_TIMEOUT)
        models = [str(item.get("id", "")) for item in payload.get("data", [])]
        if not models:
            raise LLMUnavailable("llama.cpp сервер не отдал ни одной модели")
        model = self.requested_model or models[0]
        return ModelInfo("llamacpp", model, endpoint, "OpenAI-совместимый порт без авторизации")

    def _probe_cli(self) -> ModelInfo | None:
        command = self.cli_command or "ollama run"
        binary = command.split()[0]
        if shutil.which(binary) is None:
            raise LLMUnavailable(f"CLI {binary!r} не найден в PATH")
        model = self.requested_model or "codellama"
        return ModelInfo("cli", model, command, "промпт передаётся через stdin")

    def describe(self) -> dict[str, str]:
        if self.info is not None:
            return self.info.as_dict()
        return {
            "backend": self.backend,
            "model": "",
            "endpoint": "",
            "status": "unavailable",
            "detail": self.last_error or "модель не найдена",
        }

    def available(self) -> bool:
        return self.info is not None or self.probe() is not None

    # --------------------------------------------------------------- complete

    def complete(self, system: str, prompt: str, max_tokens: int = 2048) -> str:
        """Запросить ответ модели. Бросает :class:`LLMUnavailable`, если её нет."""
        if self.info is None and self.probe() is None:
            raise LLMUnavailable(self.last_error or "локальная модель недоступна")
        info = self.info
        assert info is not None  # for type checkers; probe() guarantees it
        if info.backend == "ollama":
            return self._complete_ollama(info, system, prompt, max_tokens)
        if info.backend == "llamacpp":
            return self._complete_llamacpp(info, system, prompt, max_tokens)
        return self._complete_cli(info, system, prompt)

    def _complete_ollama(self, info: ModelInfo, system: str, prompt: str, max_tokens: int) -> str:
        payload = {
            "model": info.model,
            "stream": False,
            "options": {"temperature": 0.1, "num_predict": max_tokens},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
        }
        data = _post_json(f"{info.endpoint}/api/chat", payload, self.timeout)
        return str(data.get("message", {}).get("content", ""))

    def _complete_llamacpp(self, info: ModelInfo, system: str, prompt: str, max_tokens: int) -> str:
        payload = {
            "model": info.model,
            "temperature": 0.1,
            "max_tokens": max_tokens,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
        }
        data = _post_json(f"{info.endpoint}/v1/chat/completions", payload, self.timeout)
        choices = data.get("choices") or [{}]
        return str(choices[0].get("message", {}).get("content", ""))

    def _complete_cli(self, info: ModelInfo, system: str, prompt: str) -> str:
        argv = [*info.endpoint.split(), info.model]
        completed = subprocess.run(
            argv,
            input=f"{system}\n\n{prompt}",
            capture_output=True,
            text=True,
            timeout=self.timeout,
            check=False,
        )
        if completed.returncode != 0:
            raise LLMUnavailable(f"CLI вернул {completed.returncode}: {completed.stderr[:500]}")
        return completed.stdout
