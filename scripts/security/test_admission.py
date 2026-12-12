import json
import subprocess
import unittest
from unittest.mock import patch
import admission as gate


class Tests(unittest.TestCase):
    def setUp(self):
        self.commit = "a" * 40
        self.digests = dict(backend="sha256:" + "b"*64, edge="sha256:" + "e"*64)
        self.record = dict(commit=self.commit, workflow=gate.WORKFLOW, environment="staging",
                           public_output_check="passed", promotion_allowed=False,
                           images={k: f"ghcr.io/ramihamed20/lockin-{k}@{v}"
                                   for k, v in self.digests.items()})

    @patch("admission.run")
    def test_identity(self, run):
        gate.admit(self.record, self.commit, self.digests)
        self.assertEqual([c.args[0] for c in run.call_args_list], ["cosign","trivy"]*2)
        for call in run.call_args_list[::2]:
            for value in [gate.ISSUER, gate.REPO, self.commit, "https://github.com/"+gate.WORKFLOW]:
                self.assertIn(value, call.args)

    @patch("admission.run")
    def test_unexpected_inputs(self, run):
        for change in [dict(commit="c"*40), dict(workflow="other"), dict(environment="production"),
                       dict(promotion_allowed=True), dict(images={**self.record["images"], "edge":"latest"}),
                       dict(images={**self.record["images"], "edge":self.record["images"]["backend"]})]:
            with self.assertRaises(ValueError):
                gate.admit(self.record | change, self.commit, self.digests)
        run.assert_not_called()

    @patch("admission.run")
    def test_verifier_and_scanner_fail_closed(self, run):
        for n in range(4):
            run.side_effect = [b""] * n + [subprocess.CalledProcessError(1, "check")]
            with self.assertRaises(subprocess.CalledProcessError):
                gate.admit(self.record, self.commit, self.digests)

    @patch("admission.run")
    def test_runtime(self, run):
        digest = self.digests["edge"]
        host = dict(ReadonlyRootfs=True, Privileged=False, CapAdd=None, CapDrop=["ALL"],
                    Memory=100, NetworkMode="private", PidMode="", Devices=[],
                    SecurityOpt=["no-new-privileges:true"])
        for change in [{}, dict(Privileged=True), dict(NetworkMode="host"), dict(Memory=0)]:
            run.side_effect = [(digest+" 10001:10001 running lockin-staging-v2").encode(),
                               digest.encode(), json.dumps(host | change).encode(), b"[]"]
            if change:
                with self.assertRaises(ValueError):
                    gate.check_runtime("fixture", "c"*64)
            else:
                gate.check_runtime("fixture", "c"*64)


if __name__ == "__main__":
    unittest.main()
