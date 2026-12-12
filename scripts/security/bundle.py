"""Verify an offline staging image bundle against an independently provisioned key."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import subprocess


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def verify(folder, key, commit, purpose="staging"):
    # Parse exactly the bytes authenticated by Cosign, even if the file changes.
    manifest = (folder / "manifest.json").read_bytes()
    subprocess.run(["cosign", "verify-blob", "--key", str(key), "--signature",
                    str(folder / "manifest.sig"), "--offline", "--insecure-ignore-tlog", "-"],
                   input=manifest,
                   capture_output=True, timeout=60, check=True)
    record = json.loads(manifest)
    if (not re.fullmatch("[a-f0-9]{40}", commit) or record["commit"] != commit or
            record["purpose"] != purpose or record["repository"] != "ramihamed20/lockin1"
            or record["branch"] != "0.1.6" or record["production"] is not False):
        raise ValueError("Release identity rejected")
    for role in ("backend", "edge"):
        image = record["images"][role]
        if not re.fullmatch("sha256:[a-f0-9]{64}", image["id"]):
            raise ValueError("Invalid image identity")
        for suffix in ("tar", "spdx.json"):
            if digest(folder / f"{role}.{suffix}") != image[suffix]:
                raise ValueError("Artifact digest mismatch")
    return record


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("trusted_key", type=Path)
    parser.add_argument("approved_commit")
    args = parser.parse_args()
    verify(args.folder, args.trusted_key, args.approved_commit)
    print("Offline signature and archive hashes verified. Deployment not performed.")
