#!/usr/bin/env python3
"""OpenAPI schema regression ratchet using drf-spectacular.

Generates the OpenAPI schema into a temporary file, parses warning/error counts,
and enforces that new changes do not exceed the approved baseline ratchet in
quality/config/gate-policy.json.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
POLICY_PATH = ROOT / "quality" / "config" / "gate-policy.json"


def main() -> int:
    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    ratchets = policy["baseline_ratchets"]
    max_warnings = int(ratchets["openapi_unique_warnings_baseline"])
    max_errors = int(ratchets["openapi_unique_errors_baseline"])

    python_bin = os.environ.get("LOCKIN_PYTHON", sys.executable)
    env = dict(os.environ)
    env.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.test")

    with tempfile.NamedTemporaryFile(suffix=".yaml", delete=True) as tmp:
        proc = subprocess.run(
            [python_bin, "manage.py", "spectacular", "--validate", "--file", tmp.name],
            cwd=ROOT / "backend",
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
        )

    output = (proc.stdout or "") + "\n" + (proc.stderr or "")
    warn_m = re.search(r"Warnings:\s*(\d+)\s*\((\d+)\s*unique\)", output)
    err_m = re.search(r"Errors:\s*(\d+)\s*\((\d+)\s*unique\)", output)

    unique_warnings = int(warn_m.group(2)) if warn_m else 0
    unique_errors = int(err_m.group(2)) if err_m else 0

    result = {
        "returncode": proc.returncode,
        "unique_warnings": unique_warnings,
        "unique_errors": unique_errors,
        "baseline_max_warnings": max_warnings,
        "baseline_max_errors": max_errors,
        "passed": proc.returncode == 0
        and unique_warnings <= max_warnings
        and unique_errors <= max_errors,
    }
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
