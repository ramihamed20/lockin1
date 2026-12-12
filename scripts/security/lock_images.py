"""Resolve build inputs only from an operator-reviewed, out-of-tree digest file."""
from pathlib import Path
import json
import re


def pin(work, lock):
    entries = json.loads(Path(lock).read_text())
    used = {}
    def pinned(tag):
        digest = entries[tag]
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
            raise ValueError("Expected immutable SHA256")
        used[tag] = digest
        return tag + "@" + digest

    for name in ("backend/Dockerfile","frontend/Dockerfile","scripts/security/Dockerfile.test"):
        path = work/name
        data = path.read_text()
        data, n = re.subn(r"^FROM ([^\s]+)",lambda m:"FROM "+pinned(m[1]),data,flags=re.M)
        if not n:
            raise ValueError("Missing base image")
        path.write_text(data)
    compose = work/"scripts/security/compose.test.yaml"
    tag = "postgres:18.4-alpine"
    source = compose.read_text()
    if source.count(tag) != 1:
        raise ValueError("Unexpected database configuration")
    compose.write_text(source.replace(tag,pinned(tag)))
    return used
