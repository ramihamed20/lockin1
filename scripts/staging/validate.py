"""Refuse a rendered Compose plan that can touch production state or ports."""
import json
import re
import sys


def preview_host(host):
    return host == "staging.lockin.ly" or bool(re.fullmatch(
        r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com", host
    ))


def validate(plan):
    assert plan.get("name") == "lockin-staging", "Unexpected Compose project"
    services = plan["services"]
    host = services["backend"]["environment"]["DJANGO_ALLOWED_HOSTS"]
    assert preview_host(host), "Wrong hostname"
    for name, service in services.items():
        assert not service.get("ports"), f"Host ports are forbidden: {name}"
        assert not service.get("container_name"), "Fixed container names are forbidden"
        assert service.get("network_mode") != "host", "Host networking is forbidden"
        for volume in service.get("volumes", []):
            if volume.get("type") == "bind":
                source = volume["source"]
                assert "/secure/lockin/" not in source, "Production secrets mount"
                assert not source.endswith("docker.sock"), "Docker socket mount"
    for service in ("release", "preflight", "backend") + tuple(name for name in ("operations-scheduler", "file-scan-worker", "written-exam-worker") if name in services):
        env = services[service]["environment"]
        assert env.get("DJANGO_SETTINGS_MODULE") == "config.settings.staging", "Staging settings required"
        assert env["POSTGRES_HOST"] == "db", "External database forbidden"
        assert env["POSTGRES_DB"] == "lockin_staging", "Wrong database"
        assert env["DJANGO_ALLOWED_HOSTS"] == host, "Wrong hostname"
        assert env["PUBLIC_APP_URL"] == f"https://{host}", "Wrong app URL"
        assert env["DJANGO_CSRF_TRUSTED_ORIGINS"] == f"https://{host}", "Wrong CSRF origin"
        assert env["EMAIL_HOST"] == "mailpit", "Real SMTP forbidden"
        assert env["STORAGE_BACKEND"] == "filesystem", "External storage forbidden"
        assert env["PAYMENT_PROVIDER"] == "none", "Real payment provider forbidden"
        for key in ("TELEGRAM_WEBHOOK_SECRET_TOKEN", "APPLE_OAUTH_SERVICES_ID", "YOUTUBE_API_KEY"):
            assert not env.get(key), f"External integration must be configured separately: {key}"
        staging_google_oauth_opt_in = str(env.get("STAGING_GOOGLE_OAUTH_ENABLED", "")).strip().lower() in {"1", "true", "yes", "on"}
        if env.get("GOOGLE_OAUTH_CLIENT_ID"):
            assert staging_google_oauth_opt_in, "External integration must be configured separately: GOOGLE_OAUTH_CLIENT_ID"
            assert env.get("GOOGLE_OAUTH_REDIRECT_URI") == f"https://{host}/api/v1/auth/oauth/google/callback", (
                "Staging Google OAuth must use the staging callback URI"
            )
        staging_tg_opt_in = str(env.get("LIBYANA_STAGING_TELEGRAM_NOTIFICATIONS_ENABLED", "")).strip().lower() in {"1", "true", "yes", "on"}
        if env.get("TELEGRAM_BOT_TOKEN"):
            assert staging_tg_opt_in, "External integration must be configured separately: TELEGRAM_BOT_TOKEN"
            assert env.get("TELEGRAM_PAYMENT_CHAT_ID") or env.get("TELEGRAM_ADMIN_CHAT_ID"), (
                "Staging Telegram notifications require TELEGRAM_PAYMENT_CHAT_ID or TELEGRAM_ADMIN_CHAT_ID"
            )
    for volume in plan.get("volumes", {}).values():
        assert not volume.get("external"), "External volume forbidden"
        assert volume.get("name", "").startswith("lockin-staging_"), "Non-staging volume"
    for network in plan.get("networks", {}).values():
        assert not network.get("external"), "External network forbidden"
        assert network.get("name", "").startswith("lockin-staging_"), "Non-staging network"
    for secret in plan.get("secrets", {}).values():
        source = secret.get("file", "")
        assert source == "/dev/null" or "/.runtime/staging/" in source, "Non-staging secret"
    for name in ("backend", "release", "preflight", "edge") + tuple(name for name in ("written-exam-worker",) if name in services):
        assert re.fullmatch(r"ghcr\.io/ramihamed20/lockin-(backend|edge):staging-[0-9a-f]{40}", services[name].get("image", "")), "Only immutable staging images are allowed"
    edge_volumes = services["edge"]["volumes"]
    assert any(v["target"] == "/run/staging/htpasswd" for v in edge_volumes), "Missing access gate"
    config = "/deploy/staging/nginx.dev.conf" if "frontend-dev" in services else "/deploy/staging/nginx.conf"
    assert any(v["target"] == "/etc/nginx/conf.d/default.conf" and v["source"].endswith(config) for v in edge_volumes), "Missing staging edge config"
    if "frontend-dev" in services:
        frontend = services["frontend-dev"]
        assert frontend["image"] == "node:24.16.0-bookworm-slim", "Unexpected development runtime"
        assert frontend.get("environment", {}).get("VITE_WALLET_PILOT") == "true", "Staging frontend wallet flag missing"
        mounts = frontend.get("volumes", [])
        assert len(mounts) == 3, "Unexpected development mounts"
        assert any(v["type"] == "bind" and v["source"].endswith("/frontend") and v["target"] == "/app" and v.get("read_only") for v in mounts), "Frontend source must be read-only"
        dependency_mounts = {v["target"]: v["source"] for v in mounts if v["type"] == "volume"}
        assert dependency_mounts == {
            "/app/node_modules": "dev_node_modules",
            "/deps/node_modules": "dev_node_modules",
        }, "Missing isolated dependencies"
        assert not frontend.get("secrets"), "Development frontend must not mount credentials"


if __name__ == "__main__":
    try:
        validate(json.load(sys.stdin))
    except (AssertionError, KeyError, TypeError, ValueError) as error:
        raise SystemExit(f"Staging isolation check failed: {error}") from error
    print("Staging isolation check passed.")
