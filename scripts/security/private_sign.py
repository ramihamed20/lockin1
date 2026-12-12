"""Sign exact staging images using a separately provisioned owner key.

No public transparency log or keyless certificate is used. This is an operator
signing tool, not release approval: confirm the build and scan evidence first.
"""
import argparse
import re
from pathlib import Path

from admission import REPO, ROLES, annotations, require, run, verify_signature


def sign(commit, digests, private_key, trusted_key):
    require(re.fullmatch("[0-9a-f]{40}", commit) and set(digests) == set(ROLES))
    require(all(re.fullmatch("sha256:[0-9a-f]{64}", d) for d in digests.values()))
    require(trusted_key.is_file() and trusted_key.stat().st_size > 0)
    require(private_key == "env://COSIGN_PRIVATE_KEY" or Path(private_key).is_file())
    # Check the private/public pairing before publishing any signatures.
    actual = run("cosign", "public-key", "--key", private_key)
    require(actual.strip() == trusted_key.read_bytes().strip())
    for role in ROLES:
        image = f"ghcr.io/{REPO.split('/')[0]}/lockin-{role}@{digests[role]}"
        run("cosign", "sign", "--yes", "--key", private_key, "--tlog-upload=false",
            *annotations(commit, role), image)
        verify_signature(image, commit, role, trusted_key)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("commit")
    parser.add_argument("--private-key", required=True)
    parser.add_argument("--trusted-key", required=True, type=Path)
    for role in ROLES:
        parser.add_argument("--" + role, required=True)
    args = parser.parse_args()
    try:
        sign(args.commit, {r: getattr(args, r) for r in ROLES},
             args.private_key, args.trusted_key)
    except Exception:
        raise SystemExit("HOLD: private signing or verification failed") from None
    print("Both staging image signatures verified. No deployment performed.")
