#!/usr/bin/env python3
"""Classify whether a Master diff changes executable contract behavior."""
from __future__ import annotations
import re
import subprocess
import sys

PATH = "tolk/contracts/QuasarMaster.tolk"
COMMON = "tolk/contracts/QuasarCommon.tolk"
RENAMES = (("masterPayoutOf", "payoutOf"), ("masterNextPayoutId", "nextPayoutId"))
ABI = (
    r"(?m)^struct \\(0x946a98b6\\) Deploy \\{\\s*queryId: uint64\\s*\\}",
    r"(?m)^struct \\(0xaff90f57\\) DeployOk \\{\\s*queryId: uint64\\s*\\}",
)
def show(rev: str, path: str) -> str:
    return subprocess.check_output(["git", "show", f"{rev}:{path}"], text=True)
def normalize(source: str) -> str:
    for pattern in ABI:
        source = re.sub(pattern, "", source)
    source = re.sub(r"(?m)^\\s*//.*$", "", source)
    for new, old in RENAMES:
        source = re.sub(rf"\\b{new}\\b", old, source)
    return re.sub(r"\\s+", "", source)
def main() -> int:
    if len(sys.argv) != 3:
        print("usage: classify_master_mutation_scope.py <base> <head>", file=sys.stderr); return 2
    base, head = sys.argv[1:]
    old, new = show(base, PATH), show(head, PATH)
    common = show(head, COMMON)
    for pattern in ABI:
        if not re.search(pattern, old) or not re.search(pattern, common):
            print("ABI relocation could not be verified; require mutation run", file=sys.stderr); return 2
    if normalize(old) == normalize(new):
        print("no-behavioral-diff")
    else:
        print("behavioral-diff")
    return 0
if __name__ == "__main__":
    raise SystemExit(main())
