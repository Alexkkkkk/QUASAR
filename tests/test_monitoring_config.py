"""Offline tests for the read-only monitoring reference config validator."""

from __future__ import annotations

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.validate_monitoring_config import validate

REPO = Path(__file__).resolve().parents[1]
CONFIG = REPO / "monitoring" / "monitoring.example.json"


class MonitoringConfigTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.config = json.loads(CONFIG.read_text(encoding="utf-8"))

    def test_reference_config_is_valid(self) -> None:
        self.assertIs(validate(self.config), self.config)

    def test_http_endpoint_is_rejected(self) -> None:
        config = copy.deepcopy(self.config)
        config["api"]["toncenter"] = "http://testnet.toncenter.com/api/v2"
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            validate(config)

    def test_duplicate_monitor_id_is_rejected(self) -> None:
        config = copy.deepcopy(self.config)
        config["monitors"].append(copy.deepcopy(config["monitors"][0]))
        with self.assertRaisesRegex(ValueError, "unique"):
            validate(config)

    def test_stale_data_monitor_cannot_be_removed(self) -> None:
        config = copy.deepcopy(self.config)
        config["monitors"] = [m for m in config["monitors"] if m["id"] != "self-freshness"]
        with self.assertRaisesRegex(ValueError, "required monitors"):
            validate(config)

    def test_cli_fails_closed_for_unknown_field_shape(self) -> None:
        config = copy.deepcopy(self.config)
        config["contracts"]["defi"] = "not-an-object"
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "monitoring.json"
            path.write_text(json.dumps(config), encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "scripts/validate_monitoring_config.py", str(path)],
                text=True,
                capture_output=True,
                cwd=REPO,
                check=False,
            )
        self.assertNotEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
