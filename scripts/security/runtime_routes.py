"""Emit declared view policies under Django test settings without requesting user data."""
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
if os.environ.get("DJANGO_SETTINGS_MODULE") != "config.settings.test":
    raise SystemExit("Test settings required")

import django
django.setup()
from django.urls import URLResolver, get_resolver


def inventory(patterns, prefix=""):
    for route in patterns:
        path = prefix + str(route.pattern)
        if isinstance(route, URLResolver):
            yield from inventory(route.url_patterns, path)
            continue
        if not path.startswith("api/v1/"):
            continue
        cb = route.callback
        cls = getattr(cb, "cls", None) or getattr(cb, "view_class", None)
        init = getattr(cb, "initkwargs", None) or getattr(cb, "view_initkwargs", {})
        def names(field):
            items = init.get(field, getattr(cls, field, None))
            return [getattr(x, "__name__", "composed") for x in items] if items is not None else None
        methods = None
        if cls:
            methods = set(getattr(cb, "actions", {})) or {
                m for m in cls.http_method_names if hasattr(cls, m)
            }
            if "get" in methods and "head" in cls.http_method_names:
                methods.add("head")
        yield dict(path=path, view=getattr(cls or cb, "__name__", "unknown"),
                   methods=sorted(methods) if methods else None,
                   authentication=names("authentication_classes"),
                   permissions=names("permission_classes"),
                   throttles=names("throttle_classes"),
                   custom_permissions="get_permissions" in vars(cls) if cls else None,
                   object_checks="unverified")


rows = list(inventory(get_resolver().url_patterns))
if not rows or not any(r["path"] == "api/v1/payments" for r in rows):
    raise SystemExit("Missing expected registrations")
Path("route-policy.json").write_text(json.dumps(rows, indent=2))
print("Resolved API registrations", len(rows), "with method metadata", sum(bool(r["methods"]) for r in rows))
