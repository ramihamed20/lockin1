import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import admission as gate
import private_sign


class Tests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.key = Path(folder.name) / "trusted.pub"
        self.key.write_bytes(b"fixture public key")
        self.commit = "a" * 40
        self.digests = dict(backend="sha256:" + "b"*64, edge="sha256:" + "e"*64)
        self.record = dict(commit=self.commit, workflow=gate.WORKFLOW, environment="staging",
                           public_output_check="passed", promotion_allowed=False,
                           images={k: f"ghcr.io/ramihamed20/lockin-{k}@{v}"
                                   for k, v in self.digests.items()})

    @patch("admission.run")
    def test_identity(self, run):
        gate.admit(self.record, self.commit, self.digests, self.key)
        self.assertEqual([c.args[0] for c in run.call_args_list], ["cosign","trivy"]*2)
        for role, call in zip(gate.ROLES, run.call_args_list[::2]):
            self.assertEqual(call.args[:5], ("cosign", "verify", "--key", str(self.key),
                                             "--insecure-ignore-tlog=true"))
            self.assertEqual(call.args[5:-1], gate.annotations(self.commit, role))
            self.assertEqual(call.args[-1], self.record["images"][role])
        for call in run.call_args_list[1::2]:
            self.assertIn("HIGH,CRITICAL", call.args)

    @patch("admission.run")
    def test_missing_key_rejected_before_verify(self, run):
        self.key.unlink()
        with self.assertRaises(ValueError):
            gate.admit(self.record, self.commit, self.digests, self.key)
        run.assert_not_called()

    @patch("private_sign.verify_signature")
    @patch("private_sign.run")
    def test_private_signing(self, run, verify):
        run.return_value = self.key.read_bytes()
        private_sign.sign(self.commit, self.digests, "env://COSIGN_PRIVATE_KEY", self.key)
        self.assertEqual(run.call_args_list[0].args,
                         ("cosign", "public-key", "--key", "env://COSIGN_PRIVATE_KEY"))
        for role, call in zip(gate.ROLES, run.call_args_list[1:]):
            self.assertIn("--tlog-upload=false", call.args)
            self.assertEqual(call.args[-1], self.record["images"][role])
            self.assertEqual(call.args[6:-1], gate.annotations(self.commit, role))
        self.assertEqual(verify.call_count, 2)

    @patch("private_sign.run")
    def test_wrong_key_rejected_before_signing(self, run):
        run.return_value = b"different public key"
        with self.assertRaises(ValueError):
            private_sign.sign(self.commit, self.digests, "env://COSIGN_PRIVATE_KEY", self.key)
        self.assertEqual(run.call_count, 1)

    @patch("admission.run")
    def test_unexpected_inputs(self, run):
        for change in [dict(commit="c"*40), dict(workflow="other"), dict(environment="production"),
                       dict(promotion_allowed=True), dict(images={**self.record["images"], "edge":"latest"}),
                       dict(images={**self.record["images"], "edge":self.record["images"]["backend"]})]:
            with self.assertRaises(ValueError):
                gate.admit(self.record | change, self.commit, self.digests, self.key)
        run.assert_not_called()

    @patch("admission.run")
    def test_verifier_and_scanner_fail_closed(self, run):
        for n in range(4):
            run.side_effect = [b""] * n + [subprocess.CalledProcessError(1, "check")]
            with self.assertRaises(subprocess.CalledProcessError):
                gate.admit(self.record, self.commit, self.digests, self.key)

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
