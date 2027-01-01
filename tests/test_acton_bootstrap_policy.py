from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_acton_bootstrap_uses_only_the_pinned_official_release() -> None:
    script = (ROOT / "scripts" / "setup-toolchain.sh").read_text(encoding="utf-8")

    assert (
        'PINNED_URL="https://github.com/ton-blockchain/acton/releases/download/v${PINNED}/acton-installer.sh"'
        in script
    )
    assert "releases/latest" not in script
    assert "Refusing to install the moving latest channel" in script


def test_acton_bootstrap_keeps_the_exact_cli_version_check() -> None:
    script = (ROOT / "scripts" / "setup-toolchain.sh").read_text(encoding="utf-8")

    assert 'if [[ "$INSTALLED" != "$PINNED" ]]; then' in script
    assert 'echo "error: acton $INSTALLED is installed; expected $PINNED"' in script
