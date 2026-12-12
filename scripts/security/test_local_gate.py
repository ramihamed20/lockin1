import subprocess
import json
from lock_images import pin
import tempfile
import unittest
from pathlib import Path

import yaml
from bundle import digest


class LocalTests(unittest.TestCase):
    def test_isolation(self):
        spec = yaml.safe_load(Path(__file__).with_name("compose.test.yaml").read_text())
        self.assertTrue(spec["networks"]["private"]["internal"])
        self.assertEqual(spec["services"]["db"]["image"],"postgres:18.4-alpine")
        for service in spec["services"].values():
            self.assertFalse(set(service) & {"ports","volumes","privileged","network_mode"})
            self.assertEqual(service["networks"], ["private"])
            self.assertLessEqual(service["cpus"],1)
            self.assertIn("mem_limit", service)

    def test_locked_bases(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            for name in ("frontend/Dockerfile","backend/Dockerfile","scripts/security/Dockerfile.test"):
                path = work/name
                path.parent.mkdir(parents=True,exist_ok=True)
                path.write_text("FROM example:v1 AS build\nFROM example:v1\n")
            (work/"scripts/security/compose.test.yaml").write_text("image: postgres:18.4-alpine")
            lock = work/"lock"
            lock.write_text('{"example:v1":"latest"}')
            with self.assertRaises(ValueError):
                pin(work,lock)
            lock.write_text(json.dumps({k:"sha256:"+"1"*64 for k in
                                        ("example:v1","postgres:18.4-alpine")}))
            self.assertEqual(len(pin(work,lock)),2)
            self.assertEqual(path.read_text().count("@sha256:"),2)

    def test_digest_mutation(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/"artifact"
            path.write_bytes(b"first")
            before = digest(path)
            path.write_bytes(b"second")
            self.assertNotEqual(before,digest(path))

    def test_real_local_signature(self):
        with tempfile.TemporaryDirectory() as d:
            def run(*args):
                return subprocess.run(["openssl",*args], cwd=d, capture_output=True, timeout=10)
            for name in ("owner","other"):
                run("genpkey","-algorithm","ED25519","-out",name).check_returncode()
                run("pkey","-in",name,"-pubout","-out",name+".pub").check_returncode()
            path = Path(d)/"manifest"
            path.write_bytes(b"test-only")
            run("pkeyutl","-sign","-rawin","-inkey","owner","-in","manifest","-out","sig").check_returncode()
            def verify(key):
                return run("pkeyutl","-verify","-rawin","-pubin","-inkey",key+".pub",
                           "-in","manifest","-sigfile","sig").returncode
            self.assertEqual(verify("owner"),0)
            self.assertNotEqual(verify("other"),0)
            path.write_bytes(b"changed")
            self.assertNotEqual(verify("owner"),0)
            (Path(d)/"sig").unlink()
            self.assertNotEqual(verify("owner"),0)


if __name__ == "__main__":
    unittest.main()
