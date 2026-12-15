"""Exit nonzero unless this interpreter satisfies the branch's Python pins."""

import sys
import tomllib
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

from packaging.requirements import Requirement

pins = tomllib.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["project"]["dependencies"]
if len(sys.argv) == 3:
    Path(sys.argv[2]).write_text("\n".join(pins) + "\n", encoding="utf-8")
    raise SystemExit(0)
for pin in pins:
    requirement = Requirement(pin)
    if requirement.marker and not requirement.marker.evaluate():
        continue
    try:
        if version(requirement.name) not in requirement.specifier:
            raise SystemExit(1)
    except PackageNotFoundError:
        raise SystemExit(1) from None
