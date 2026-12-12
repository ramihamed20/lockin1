"""Staging only. Run from a trusted checkout with independent release inputs."""
import argparse
import json
import re
import subprocess
from pathlib import Path

REPO = "ramihamed20/lockin1"
REF = "refs/heads/0.1.6"
WORKFLOW = f"{REPO}/.github/workflows/staging-images.yml@{REF}"
ISSUER = "https://token.actions.githubusercontent.com"
ROLES = ("backend", "edge")


def require(condition):
    if not condition:
        raise ValueError("Staging admission denied")


def validate(record, commit, digests):
    require(re.fullmatch("[0-9a-f]{40}", commit) and record["commit"] == commit)
    require(record["workflow"] == WORKFLOW and record["environment"] == "staging")
    require(record["promotion_allowed"] is False and record["public_output_check"] == "passed")
    require(set(record["images"]) == set(ROLES) == set(digests))
    for role in ROLES:
        digest = digests[role]
        require(re.fullmatch("sha256:[0-9a-f]{64}", digest))
        require(record["images"][role] == f"ghcr.io/ramihamed20/lockin-{role}@{digest}")


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, timeout=600).stdout


def admit(record, commit, digests):
    validate(record, commit, digests)
    for image in record["images"].values():
        run("cosign", "verify", "--certificate-identity", "https://github.com/" + WORKFLOW,
            "--certificate-oidc-issuer", ISSUER, "--certificate-github-workflow-repository",
            REPO, "--certificate-github-workflow-ref", REF, "--certificate-github-workflow-sha",
            commit, image)
        run("trivy", "image", "--image-src", "remote", "--scanners", "vuln",
            "--severity", "HIGH,CRITICAL", "--exit-code", "1", "--quiet", image)


def check_runtime(image, container):
    require(re.fullmatch("[0-9a-f]{64}", container))
    # Project labels and immutable ID are checked without emitting environment variables.
    template = ('{{.Image}} {{.Config.User}} {{.State.Status}} '
                '{{index .Config.Labels "com.docker.compose.project"}}')
    meta = run("docker", "inspect", "--type", "container", "--format", template, container)
    expected = run("docker", "image", "inspect", "--format", "{{.Id}}", image).decode().strip()
    require(re.fullmatch("sha256:[0-9a-f]{64}", expected))
    require(meta.decode().split() == [expected, "10001:10001", "running", "lockin-staging-v2"])
    host = json.loads(run("docker", "inspect", "--format", "{{json .HostConfig}}", container))
    require(host["ReadonlyRootfs"] and not host["Privileged"] and not host["CapAdd"])
    require("ALL" in (host["CapDrop"] or []) and host["Memory"] > 0)
    require(host["NetworkMode"] != "host" and host["PidMode"] != "host" and not host["Devices"])
    require(any(x in ("no-new-privileges", "no-new-privileges:true")
                for x in host["SecurityOpt"] or []))
    mounts = json.loads(run("docker", "inspect", "--format", "{{json .Mounts}}", container))
    for mount in mounts:
        require(mount["Type"] != "bind" or
                (not mount["RW"] and mount["Destination"].startswith("/run/secrets/")))
        require("docker.sock" not in str(mount))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path)
    parser.add_argument("commit")
    for role in ROLES:
        parser.add_argument("--" + role, required=True)
        parser.add_argument("--" + role + "-container", required=True)
    args = parser.parse_args()
    try:
        data = json.loads(args.manifest.read_text())
        admit(data, args.commit, {r: getattr(args, r) for r in ROLES})
        for role in ROLES:
            check_runtime(data["images"][role], getattr(args, role + "_container"))
    except (ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError):
        raise SystemExit("HOLD: incomplete or invalid staging evidence") from None
    print("Staging identity and selected runtime checks passed. Production remains on HOLD.")
