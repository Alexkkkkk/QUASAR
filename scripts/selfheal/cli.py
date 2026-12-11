"""CLI самовосстанавливающегося слоя.

    python3 -m scripts.selfheal.cli doctor
    python3 -m scripts.selfheal.cli heal [--profile quick|full] [--max-rounds N]
    python3 -m scripts.selfheal.cli gates
    python3 -m scripts.selfheal.cli watch --interval 60 --max-rounds 3

Возвращаемые коды: 0 — всё зелёное, 1 — падения остались, 2 — ошибка
конфигурации или окружения.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .fixers import DENY_PATTERNS
from .gates import PROFILES, default_gates, gate_available
from .llm import ENV_BACKEND, ENV_MODEL, LLMPolicyViolation, LocalLLM
from .loop import SelfHealLoop


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def cmd_doctor(args: argparse.Namespace) -> int:
    root = Path(args.root).resolve() if args.root else repo_root()
    llm = LocalLLM(backend=args.backend, model=args.model)
    try:
        info = llm.probe()
    except LLMPolicyViolation as exc:
        print(f"[selfheal] policy: {exc}", file=sys.stderr)
        return 2
    payload = {
        "repo": str(root),
        "model": info.as_dict() if info else llm.describe(),
        "keys_required": False,
        "protected_paths": list(DENY_PATTERNS),
        "gates": {},
    }
    for profile in PROFILES:
        for gate in default_gates(root, profile):
            available, reason = gate_available(gate, root)
            payload["gates"].setdefault(profile, []).append(
                {
                    "name": gate.name,
                    "category": gate.category,
                    "available": available,
                    "reason": reason,
                }
            )
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


def cmd_gates(args: argparse.Namespace) -> int:
    root = Path(args.root).resolve() if args.root else repo_root()
    loop = SelfHealLoop(root=root, profile=args.profile)
    results = loop.run_all()
    for result in results:
        mark = "OK " if result.ok else ("SKIP" if result.signal == "skipped" else "FAIL")
        print(f"[{mark}] {result.gate.name:<16} exit={result.exit_code} {result.duration:.2f}s")
        for line in result.details[:5]:
            print(f"        {line}")
    return 0 if all(result.ok for result in results) else 1


def _run_heal(args: argparse.Namespace) -> int:
    root = Path(args.root).resolve() if args.root else repo_root()
    llm = LocalLLM(backend=args.backend, model=args.model)
    loop = SelfHealLoop(root=root, profile=args.profile, max_rounds=args.max_rounds, llm=llm)
    report = loop.run()
    path = loop.save_report(report)
    print(report.to_markdown())
    print(f"[selfheal] отчёт: {path}")
    if not args.quiet:
        for record in report.rounds:
            for action in record.actions:
                if action.get("step") == "llm" and action.get("applied"):
                    print(f"[selfheal] модель изменила: {', '.join(action['applied'])}")
    return 0 if report.green else 1


def cmd_heal(args: argparse.Namespace) -> int:
    return _run_heal(args)


def cmd_watch(args: argparse.Namespace) -> int:
    """Цикл-сторож: повторяет heal с паузой, пока не позеленеет или не истечёт время."""
    deadline = time.monotonic() + args.minutes * 60
    attempt = 0
    while True:
        attempt += 1
        print(f"[selfheal] попытка {attempt} ({time.strftime('%H:%M:%S')})")
        code = _run_heal(args)
        if code == 0:
            return 0
        if time.monotonic() >= deadline:
            print("[selfheal] истёк лимит времени, падения остались", file=sys.stderr)
            return 1
        time.sleep(args.interval)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="selfheal", description="QUASAR self-healing loop без API-ключей"
    )
    parser.add_argument("--root", help="корень репозитория (по умолчанию — корень QUASAR)")
    sub = parser.add_subparsers(dest="command", required=True)

    doctor = sub.add_parser(
        "doctor", help="показать найденную локальную модель и доступность гейтов"
    )
    doctor.add_argument(
        "--backend", default=None, help=f"override {ENV_BACKEND}: auto|ollama|llamacpp|cli|none"
    )
    doctor.add_argument("--model", default=None, help=f"override {ENV_MODEL}")
    doctor.set_defaults(func=cmd_doctor)

    gates = sub.add_parser("gates", help="один прогон проверок без исправлений")
    gates.add_argument("--profile", choices=PROFILES, default="quick")
    gates.set_defaults(func=cmd_gates)

    heal = sub.add_parser("heal", help="чинить до зелёного (детерминированно + локальная модель)")
    heal.add_argument("--profile", choices=PROFILES, default="quick")
    heal.add_argument("--max-rounds", type=int, default=5)
    heal.add_argument("--backend", default=None)
    heal.add_argument("--model", default=None)
    heal.add_argument("--quiet", action="store_true")
    heal.set_defaults(func=cmd_heal)

    watch = sub.add_parser("watch", help="повторять heal до победы или до истечения минут")
    watch.add_argument("--profile", choices=PROFILES, default="quick")
    watch.add_argument("--max-rounds", type=int, default=3)
    watch.add_argument("--interval", type=float, default=60.0)
    watch.add_argument("--minutes", type=float, default=30.0)
    watch.add_argument("--backend", default=None)
    watch.add_argument("--model", default=None)
    watch.add_argument("--quiet", action="store_true")
    watch.set_defaults(func=cmd_watch)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
