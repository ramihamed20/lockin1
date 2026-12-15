"""Use only the tracked synthetic CI values inside the isolated test container."""
from pathlib import Path
import os
import subprocess
import sys
import yaml

steps = yaml.safe_load(Path("../.github/workflows/ci.yml").read_text())["jobs"]["backend"]["steps"]
env = next(step["env"] for step in steps if step.get("run") == "python manage.py release")
if env["DJANGO_SETTINGS_MODULE"] != "config.settings.production" or os.getenv("POSTGRES_HOST") != "db":
    raise SystemExit("Wrong fixture environment")
cfg = os.environ.copy()
cfg.update({k: str(v) for k, v in env.items() if k not in {"POSTGRES_HOST", "POSTGRES_PASSWORD"}})
subprocess.run([sys.executable, "manage.py", "check", "--deploy", "--fail-level", "WARNING"],
               env=cfg, check=True)
