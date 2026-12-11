#!/usr/bin/env python3
"""QUASAR Self-Heal fixer.

Находит упавшие CI-прогоны, забирает логи, просит LLM (Groq/Gemini) предложить
патч, применяет его на фикс-ветке и открывает/обновляет PR. В main сам не мержит —
PR обязан пройти обязательные проверки. Ограничен лимитами итераций и открытых PR.
"""
import json
import os
import subprocess
import sys
import urllib.request

REPO = os.environ.get("REPO", "Alexkkkkk/QUASAR")
TOKEN = os.environ.get("GH_TOKEN", "")
API = f"https://api.github.com/repos/{REPO}"
HEADERS = {
    "Authorization": f"token {TOKEN}",
    "Accept": "application/vnd.github+json",
    "User-Agent": "quasar-self-heal",
}
MAX_ITERATIONS = int(os.environ.get("MAX_ITERATIONS", "5"))
MAX_OPEN_FIX_PRS = int(os.environ.get("MAX_OPEN_FIX_PRS", "3"))
FIX_PREFIX = "self-heal/"
STATE_FILE = ".self_heal_state.json"


def api(method, path, body=None):
    req = urllib.request.Request(f"{API}{path}", method=method, headers=HEADERS,
                                 data=json.dumps(body).encode() if body else None)
    try:
        with urllib.request.urlopen(req) as r:
            data = r.read()
            return json.loads(data) if data else {}
    except urllib.error.HTTPError as e:
        print(f"API {method} {path} -> {e.code}: {e.read().decode()[:500]}")
        return {}


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True)


def load_state():
    try:
        with open(STATE_FILE) as f:
            return json.load(f)
    except Exception:
        return {}


def save_state(state):
    with open(STATE_FILE, "w") as f:
        json.dump(state, f)


def bump_iteration(branch):
    """Читает счётчик итераций с последнего self-heal коммита (message footer)."""
    out = sh(f"git log -1 --format=%s origin/{branch}").stdout
    for token in out.split():
        if token.startswith("[self-heal/"):
            try:
                return int(token.replace("[self-heal/", "").rstrip("]"))
            except ValueError:
                pass
    return 0


def find_failing_runs():
    """Свежие упавшие прогоны на PR-ветках (не main)."""
    runs = api("GET", "/actions/runs?per_page=20&status=failure").get("workflow_runs", [])
    seen, result = set(), []
    for r in runs:
        branch = r.get("head_branch", "")
        if branch == "main" or branch.startswith("self-heal/") or branch in seen:
            continue
        seen.add(branch)
        result.append(r)
        if len(result) >= 3:
            break
    return result


def fetch_logs(run_id):
    jobs = api("GET", f"/actions/runs/{run_id}/jobs?per_page=20").get("jobs", [])
    parts = []
    for j in jobs:
        if j.get("conclusion") not in ("failure", None):
            continue
        if any(s.get("conclusion") == "failure" for s in j.get("steps", [])) or j.get("conclusion") == "failure":
            log_resp = urllib.request.Request(j["logs_url"], headers=HEADERS)
            try:
                with urllib.request.urlopen(log_resp) as r:
                    text = r.read().decode(errors="replace")
                parts.append(f"=== JOB: {j['name']} ===\n{text[-12000:]}")
            except Exception as e:
                parts.append(f"=== JOB: {j['name']} === (log unavailable: {e})")
    return "\n\n".join(parts)[:30000]


def ask_llm(logs, branch, iteration):
    groq_key = os.environ.get("GROQ_API_KEY")
    gemini_key = os.environ.get("GEMINI_API_KEY")
    system = (
        "You are QUASAR self-heal agent. Fix the failing CI. Reply ONLY with a JSON object: "
        '{"analysis": "...", "files": [{"path": "...", "content": "full new file content"}], '
        '"commands": ["shell commands to run, optional"]}. '
        "Rules: keep changes minimal; never touch .github/workflows/security; never add external services; "
        "never touch main branch; preserve existing functionality. "
        "Do not include credentials or tokens in output."
    )
    user = f"Branch: {branch} (fix iteration {iteration} of {MAX_ITERATIONS}).\nFailing logs:\n{logs}"
    prompt = f"{system}\n\n{user}"

    if groq_key:
        body = {
            "model": "llama-3.3-70b-versatile",
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.1,
        }
        req = urllib.request.Request(
            "https://api.groq.com/openai/v1/chat/completions",
            data=json.dumps(body).encode(),
            headers={"Authorization": f"Bearer {groq_key}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read())["choices"][0]["message"]["content"]
    if gemini_key:
        body = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.1, "maxOutputTokens": 8192},
        }
        req = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
            data=json.dumps(body).encode(),
            headers={"x-goog-api-key": gemini_key, "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read())["candidates"][0]["content"]["parts"][0]["text"]
    raise SystemExit("::error::Нужен секрет GROQ_API_KEY или GEMINI_API_KEY в настройках репозитория.")


def parse_fix(raw):
    text = raw.strip()
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
    return json.loads(text)


def open_fix_pr(branch, iteration, analysis):
    existing = api("GET", "/pulls?state=open&per_page=50")
    for pr in existing if isinstance(existing, list) else []:
        if pr["head"]["ref"] == branch:
            api("PATCH", f"/pulls/{pr['number']}",
                {"body": f"## AI self-heal fix (iteration {iteration}/{MAX_ITERATIONS})\n\n{analysis}"})
            return pr["html_url"]
    pr = api("POST", "/pulls", {
        "title": f"[self-heal] AI fix for {branch} (iter {iteration})",
        "head": branch,
        "base": "main",
        "body": f"## AI self-heal fix (iteration {iteration}/{MAX_ITERATIONS})\n\n{analysis}\n\n"
                "_Автоматический PR от self-heal слоя. Мержить только после полного зелёного CI._",
    })
    return pr.get("html_url")


def main():
    state = load_state()
    events = [os.environ.get("EVENT_NAME", "workflow_dispatch")]
    mode = events[0]

    if mode == "workflow_run":
        run_id = os.environ.get("RUN_ID")
        branch = os.environ.get("HEAD_BRANCH", "")
        if not branch or branch == "main":
            print("Failing branch is main or empty — skipping.")
            return
        if bump_iteration(branch) >= MAX_ITERATIONS:
            print(f"::error::Лимит {MAX_ITERATIONS} итераций self-heal для {branch} исчерпан — требуется человек.")
            return
        fix_branch = f"self-heal/{branch}"
        logs = fetch_logs(run_id)
        if not logs:
            print("Не удалось получить логи упавших джоб — skipping.")
            return
        head_ref = branch
    else:  # schedule / manual: scan for latest failing runs
        failing = find_failing_runs()
        if not failing:
            print("Упавших CI на PR-ветках не найдено — всё в рабочем состоянии.")
            return
        run = failing[0]
        branch, run_id = run["head_branch"], str(run["id"])
        if bump_iteration(branch) >= MAX_ITERATIONS:
            print(f"::error::Лимит {MAX_ITERATIONS} итераций self-heal для {branch} исчерпан.")
            return
        fix_branch = f"self-heal/{branch}"
        logs = fetch_logs(run_id)
        head_ref = branch

    # Abort if too many open self-heal PRs already
    open_prs = [p for p in (api("GET", "/pulls?state=open&per_page=50") or [])
                if p.get("title", "").startswith("[self-heal]")]
    if len(open_prs) >= MAX_OPEN_FIX_PRS:
        print(f"Уже открыто {len(open_prs)} self-heal PR (лимит {MAX_OPEN_FIX_PRS}) — skipping.")
        return

    iteration = bump_iteration(fix_branch) + 1
    print(f"Self-heal iteration {iteration} for branch {branch}")

    raw = ask_llm(logs, branch, iteration)
    fix = parse_fix(raw)

    sh("git config user.name 'quasar-self-heal[bot]' && git config user.email 'self-heal@users.noreply.github.com'")
    sh(f"git fetch origin {head_ref} && git checkout -B {fix_branch} origin/{head_ref}")

    for f in fix.get("files", []):
        path = f["path"]
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w") as fh:
            fh.write(f["content"])
        sh(f"git add {path}")

    for cmd in fix.get("commands", [])[:5]:
        if any(bad in cmd for bad in ("curl ", "wget ", "git push --force", "chmod 777")):
            print(f"Опасная команда отклонена: {cmd}")
            continue
        print(f"$ {cmd}")
        print(sh(cmd).stdout[-1000:])

    msg = f"self-heal: AI fix iteration {iteration} [self-heal/{iteration}]\n\n{fix.get('analysis','')[:300]}"
    if sh("git diff --cached --quiet").returncode != 0:
        sh(f'git commit -m "{msg}"')
        push = sh(f"git push origin {fix_branch}")
        if push.returncode != 0:
            print("Push failed:", push.stderr[-500:])
            return
        pr_url = open_fix_pr(fix_branch, iteration, fix.get("analysis", ""))
        print(f"✅ Self-heal PR готов: {pr_url}")
    else:
        print("LLM не предложил изменений файлов — пробую просто перезапустить упавший workflow.")
        api("POST", f"/actions/runs/{run_id}/rerun-failed-jobs")


if __name__ == "__main__":
    main()
