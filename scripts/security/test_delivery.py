"""Offline structural checks. Requires PyYAML. No registry, network or secrets."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github/workflows"


def workflow(name):
    return yaml.safe_load((WORKFLOWS / name).read_text())


class DeliveryTests(unittest.TestCase):
    def test_action_references(self):
        for name in sorted(p.name for p in WORKFLOWS.glob("*.y*ml")):
            config = workflow(name)
            self.assertEqual(config["permissions"], {"contents": "read"})
            for job in config["jobs"].values():
                for step in job.get("steps", []):
                    if "uses" in step:
                        self.assertRegex(step["uses"], r"^[^@]+@[a-f0-9]{40}$")
                        if step["uses"].startswith("actions/checkout@"):
                            self.assertIs(step["with"]["persist-credentials"], False)

    def test_staging(self):
        config = workflow("staging-images.yml")
        self.assertEqual(set(config[True]), {"push"})  # YAML 1.1 parses on as True
        self.assertNotIn("main", config[True]["push"]["branches"])
        steps = config["jobs"]["build"]["steps"]
        builds = [s for s in steps if s.get("uses", "").startswith("docker/build-push-action@")]
        self.assertEqual([s["id"] for s in builds], ["backend", "edge"])
        for build in builds:
            self.assertTrue(build["with"]["sbom"])
            self.assertEqual(build["with"]["provenance"], "mode=min")
            self.assertIn(":staging-", build["with"]["tags"])

    def test_manifest(self):
        steps = workflow("staging-images.yml")["jobs"]["build"]["steps"]
        step = next(s for s in steps if s.get("name") == "Record staging image identities")
        script = "\n".join(step["run"].splitlines()[1:-1])
        good = "sha256:" + "a" * 64
        for digest in ("", "latest", good + "0", good):
            with tempfile.TemporaryDirectory() as cwd:
                env = dict(PATH=os.defpath, EDGE=digest, BACKEND=good, REPOSITORY="test",
                           GITHUB_SHA="b"*40, GITHUB_WORKFLOW_REF="test",
                           GITHUB_RUN_ID="1", GITHUB_RUN_ATTEMPT="1")
                result = subprocess.run([sys.executable, "-c", script], cwd=cwd, env=env,
                                        capture_output=True, timeout=5)
                output = Path(cwd) / "staging-images.json"
                self.assertEqual(result.returncode == 0, digest == good)
                self.assertEqual(output.exists(), digest == good)
                if output.exists():
                    record = json.loads(output.read_text())
                    self.assertIs(record["promotion_allowed"], False)
                    self.assertEqual(record["images"]["edge"], "test-edge@" + good)


if __name__ == "__main__":
    unittest.main()
