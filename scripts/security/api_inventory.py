"""Generate a registration inventory without importing Django or executing views."""
import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "backend"


def routes(source, prefix="", stack=()):
    if source in stack:
        raise ValueError("Circular URL include")
    module = ast.parse(source.read_text(encoding="utf-8"))
    for call in ast.walk(module):
        if not isinstance(call, ast.Call) or getattr(call.func, "id", "") != "path":
            continue
        route, view = call.args[:2]
        url = prefix + ast.literal_eval(route)
        if isinstance(view, ast.Call) and getattr(view.func, "id", "") == "include":
            target = ROOT.joinpath(*ast.literal_eval(view.args[0]).split(".")).with_suffix(".py")
            yield from routes(target, url, (*stack, source))
        else:
            yield url, source.relative_to(ROOT).as_posix(), ast.unparse(view)


if __name__ == "__main__":
    print("# API registration matrix")
    print("\nPhase IV local test settings resolved 495 registrations, 490 with method metadata and 593 method entries excluding HEAD and OPTIONS. These counts do not establish authorization coverage.")
    print("\nPhase II uses scripts/security/runtime_routes.py to resolve method and policy metadata in test settings. The payment history test checks a reader and another account. A complete six-role matrix remains pending.")
    print("""
Static path declarations under /api/v1/, including conditional cosmetics.
Run python3 scripts/security/api_inventory.py to regenerate. Each row is pending
method, role, queryset, object and property checks. DRF defaults require
IsAuthenticated, FeatureEnabledPermission and SubscriptionProtectedPermission.
Overrides, plain Django views and runtime registrations require separate review.
Root Django admin and conditional schema/docs routes are outside this table.

For every applicable method test anonymous, ordinary, subscribed, expired,
staff and owner identities. Compare owned and unrelated objects, assert no
side effects on denied requests and no private fields in response bodies.
Require explicit public exceptions for health, authentication and callbacks.
Staff must have the specific capability. Verify callback authenticity separately.

| Relative path | URL module | Handler | Effective access |
|---|---|---|---|""")
    for path, module, handler in sorted(routes(ROOT / "platform_core/api/urls.py")):
        print(f"| `{path}` | {module} | `{handler}` | Pending |")
