"""Safety and syntax guards for the privileged Self-Heal automation."""


def _self_heal():
    pathlib = __import__("pathlib")
    runpy = __import__("runpy")
    script = pathlib.Path(__file__).resolve().parents[1] / ".github" / "scripts" / "self_heal.py"
    return runpy.run_path(str(script)), script


def test_self_heal_script_compiles_without_execution():
    pathlib = __import__("pathlib")
    script = pathlib.Path(__file__).resolve().parents[1] / ".github" / "scripts" / "self_heal.py"
    source = script.read_text(encoding="utf-8")
    compile(source, str(script), "exec")


def test_diff_allowlist_accepts_regular_source_file():
    self_heal, _ = _self_heal()
    diff = "--- a/scripts/example.py\n+++ b/scripts/example.py\n@@ -1 +1 @@\n-old\n+new\n"
    assert self_heal["validate_diff"](diff) == (True, "ok")


def test_diff_rejects_path_traversal():
    self_heal, _ = _self_heal()
    diff = "--- a/../scripts/example.py\n+++ b/../scripts/example.py\n@@ -1 +1 @@\n-old\n+new\n"
    ok, reason = self_heal["validate_diff"](diff)
    assert not ok
    assert "небезопасный путь" in reason


def test_diff_rejects_workflow_and_contract_paths():
    self_heal, _ = _self_heal()
    for path in (".github/workflows/evil.yml", "tolk/contracts/Wallet.tolk"):
        diff = f"--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-old\n+new\n"
        assert not self_heal["validate_diff"](diff)[0]


def test_redaction_removes_known_and_common_tokens(monkeypatch):
    self_heal, _ = _self_heal()
    monkeypatch.setenv("AI_API_KEY", "quasar-test-secret-123456")
    monkeypatch.setenv("ACTIONS_ID_TOKEN_REQUEST_TOKEN", "oidc-runtime-secret-123456")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "aws-access-key-id-123456")
    sample = (
        "key=quasar-test-secret-123456 "
        "Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456 "
        "ghp_abcdefghijklmnopqrstuvwxyz123456 "
        "ACTIONS_ID_TOKEN_REQUEST_TOKEN=oidc-runtime-secret-123456 "
        "AWS_ACCESS_KEY_ID=aws-access-key-id-123456"
    )
    redacted = self_heal["redact_sensitive"](sample)
    assert "quasar-test-secret-123456" not in redacted
    assert "abcdefghijklmnopqrstuvwxyz123456" not in redacted
    assert "ghp_abcdefghijklmnopqrstuvwxyz123456" not in redacted
    assert "oidc-runtime-secret-123456" not in redacted
    assert "aws-access-key-id-123456" not in redacted


def test_candidate_python_syntax_is_checked_without_execution(tmp_path):
    self_heal, _ = _self_heal()
    valid = tmp_path / "valid.py"
    valid.write_text("value = 1\n", encoding="utf-8")
    assert self_heal["validate_candidate_sources"]([str(valid)])
    valid.write_text("def broken(:\n", encoding="utf-8")
    assert not self_heal["validate_candidate_sources"]([str(valid)])


def test_iteration_counter_reads_latest_branch_commit(monkeypatch):
    self_heal, _ = _self_heal()
    calls = []

    def fake_api(method, path):
        calls.append((method, path))
        return [{"commit": {"message": "fix: repair [self-heal/3]"}}]

    monkeypatch.setitem(self_heal["iteration_of"].__globals__, "api", fake_api)
    assert self_heal["iteration_of"]("bugfix/example") == 3
    assert calls == [("GET", "/commits?sha=bugfix%2Fexample&per_page=1")]


def test_branch_context_excludes_secret_files_and_symlinks(monkeypatch, tmp_path):
    self_heal, _ = _self_heal()
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    (scripts / "safe.py").write_text("value = 1\n", encoding="utf-8")
    (tmp_path / ".env").write_text("TOKEN=private-value\n", encoding="utf-8")
    outside = tmp_path / "outside.py"
    outside.write_text("private_value = 'do not read'\n", encoding="utf-8")
    (scripts / "linked.py").symlink_to(outside)
    monkeypatch.chdir(tmp_path)

    def fake_sh(_command):
        return type("Result", (), {"stdout": "scripts/safe.py\nscripts/linked.py\n.env\n"})()

    monkeypatch.setitem(self_heal["branch_context_files"].__globals__, "sh", fake_sh)
    assert self_heal["branch_context_files"]("bugfix/example") == ["scripts/safe.py"]


def test_failing_run_discovery_ignores_dependabot_branches(monkeypatch):
    self_heal, _ = _self_heal()

    def fake_api(method, path):
        assert method == "GET"
        assert path == "/actions/runs?per_page=20&status=failure"
        return {
            "workflow_runs": [
                {
                    "id": 1,
                    "head_branch": "dependabot/npm_and_yarn/root-1",
                    "head_repository": {"full_name": "Alexkkkkk/QUASAR"},
                },
                {
                    "id": 2,
                    "head_branch": "feature/fix-ui",
                    "head_repository": {"full_name": "Alexkkkkk/QUASAR"},
                },
            ]
        }

    monkeypatch.setitem(self_heal["find_failing_runs"].__globals__, "api", fake_api)
    assert [run["id"] for run in self_heal["find_failing_runs"]()] == [2]


def test_git_fetch_auth_is_ephemeral_and_scoped(monkeypatch):
    token = "quasar-test-github-token-123456"
    monkeypatch.setenv("GH_TOKEN", token)
    self_heal, _ = _self_heal()
    env = self_heal["git_auth_env"]()
    assert env["GIT_CONFIG_KEY_0"] == "http.https://github.com/.extraheader"
    assert token not in env["GIT_CONFIG_VALUE_0"]
    assert env["GIT_CONFIG_VALUE_0"].startswith("AUTHORIZATION: basic ")
    assert "credential.helper" not in env


def test_llm_falls_back_from_groq_403_to_current_gemini(monkeypatch):
    import io
    import json
    import urllib.error
    import urllib.parse

    monkeypatch.setenv("AI_PROVIDER", "groq")
    monkeypatch.delenv("AI_API_KEY", raising=False)
    monkeypatch.delenv("AI_MODEL", raising=False)
    monkeypatch.setenv("GROQ_API_KEY", "test-groq-key")
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    self_heal, _ = _self_heal()
    calls = []

    class Response:
        def __init__(self, payload):
            self.payload = payload

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def read(self):
            return json.dumps(self.payload).encode()

    def fake_urlopen(request, timeout):
        calls.append(request.full_url)
        if urllib.parse.urlparse(request.full_url).hostname == "api.groq.com":
            raise urllib.error.HTTPError(
                request.full_url, 403, "forbidden", {}, io.BytesIO(b"do not print this")
            )
        assert "models/gemini-3.8-flash:generateContent" in request.full_url
        assert timeout == 180
        return Response(
            {
                "candidates": [
                    {"content": {"parts": [{"text": "diff --git a/scripts/a.py b/scripts/a.py"}]}}
                ]
            }
        )

    monkeypatch.setattr(self_heal["urllib"].request, "urlopen", fake_urlopen)
    result = self_heal["llm_call"]("untrusted prompt")
    assert result.startswith("diff --git")
    assert len(calls) == 2
