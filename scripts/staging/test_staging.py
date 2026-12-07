import base64
import copy
from datetime import datetime
from pathlib import Path
import tempfile
import unittest

from prepare import prepare, public_key
from validate import validate


def plan():
    env = {
        "POSTGRES_HOST": "db", "POSTGRES_DB": "lockin_staging",
        "DJANGO_SETTINGS_MODULE": "config.settings.staging",
        "DJANGO_ALLOWED_HOSTS": "staging.lockin.ly", "PUBLIC_APP_URL": "https://staging.lockin.ly",
        "DJANGO_CSRF_TRUSTED_ORIGINS": "https://staging.lockin.ly",
        "EMAIL_HOST": "mailpit", "STORAGE_BACKEND": "filesystem", "PAYMENT_PROVIDER": "none",
    }
    return {
        "name": "lockin-staging",
        "services": {
            **{name: {"image": "ghcr.io/ramihamed20/lockin-backend:staging-" + "a" * 40, "environment": copy.deepcopy(env)} for name in ("release", "preflight", "backend", "operations-scheduler")},
            "edge": {"image": "ghcr.io/ramihamed20/lockin-edge:staging-" + "a" * 40, "volumes": [
                {"type": "bind", "source": "/repo/.runtime/staging/htpasswd", "target": "/run/staging/htpasswd"},
                {"type": "bind", "source": "/repo/deploy/staging/nginx.conf", "target": "/etc/nginx/conf.d/default.conf"},
            ]},
        },
        "volumes": {"data": {"name": "lockin-staging_data"}},
        "networks": {"application": {"name": "lockin-staging_application"}},
        "secrets": {"django": {"file": "/repo/.runtime/staging/django"}},
    }


class IsolationTests(unittest.TestCase):
    def test_accepts_isolated_plan(self):
        validate(plan())

    def test_refuses_production_or_external_resources(self):
        mutations = [
            lambda p: p.update(name="lockin-production"),
            lambda p: p["services"]["edge"].update(ports=[{"published": "443"}]),
            lambda p: p["services"]["backend"]["environment"].update(POSTGRES_HOST="production-db"),
            lambda p: p["services"]["backend"]["environment"].update(DJANGO_SETTINGS_MODULE="config.settings.production"),
            lambda p: p["services"]["release"]["environment"].update(DJANGO_SETTINGS_MODULE="config.settings.wallet2_test"),
            lambda p: p["services"]["backend"]["environment"].update(EMAIL_HOST="smtp.zoho.com"),
            lambda p: p["services"]["backend"]["environment"].update(TELEGRAM_BOT_TOKEN="forbidden"),
            lambda p: p["volumes"]["data"].update(name="lockin-production_lockin_postgres_data"),
            lambda p: p["networks"]["application"].update(external=True),
            lambda p: p["secrets"]["django"].update(file="/secure/lockin/django_secret_key"),
            lambda p: p["services"]["edge"].update(volumes=[]),
            lambda p: p["services"]["edge"].update(image="ghcr.io/ramihamed20/lockin-edge:latest"),
        ]
        for mutate in mutations:
            with self.subTest(mutation=mutate):
                value = plan()
                mutate(value)
                with self.assertRaises(AssertionError):
                    validate(value)

    def test_new_identity_is_private_and_cannot_overwrite_existing_keys(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            key = prepare(root, "a" * 40)
            seed = base64.b64decode((root / ".runtime/staging/offline").read_text())
            self.assertEqual(key, public_key(seed))
            self.assertEqual(len(base64.b64decode(key)), 32)
            self.assertEqual((root / ".runtime/staging").stat().st_mode & 0o777, 0o700)
            self.assertEqual((root / ".env.staging").stat().st_mode & 0o777, 0o600)
            values = dict(line.split("=", 1) for line in (root / ".env.staging").read_text().splitlines())
            # The deployment check rejects the current policy without an aware activation time.
            self.assertIsNotNone(datetime.fromisoformat(values["USER_POLICY_EFFECTIVE_AT"]).tzinfo)
            self.assertNotIn(base64.b64encode(seed).decode(), (root / ".env.staging").read_text())
            self.assertTrue((root / ".runtime/staging/htpasswd").read_text().startswith("preview:$6$"))
            with self.assertRaises(ValueError):
                prepare(root, "b" * 40)
            self.assertEqual(key, public_key(seed))

    def test_staging_keys_are_excluded_from_git_and_build_context(self):
        root = Path(__file__).resolve().parents[2]
        self.assertIn(".runtime/", (root / ".gitignore").read_text())
        self.assertIn(".runtime", (root / ".dockerignore").read_text())
        self.assertIn(".env.*", (root / ".dockerignore").read_text())

    def test_rejects_mutable_release_names(self):
        for tag in ("latest", "main", "abc", "f" * 39, "f" * 41):
            with self.subTest(tag=tag), tempfile.TemporaryDirectory() as tmp:
                with self.assertRaises(ValueError):
                    prepare(Path(tmp), tag)
                self.assertFalse((Path(tmp) / ".runtime").exists())

    def test_enforces_1024_mib_staging_runtime_memory_budget(self):
        value = plan()
        value["services"]["db"] = {"mem_limit": 256 * 1024 * 1024}
        value["services"]["backend"]["mem_limit"] = 512 * 1024 * 1024
        value["services"]["edge"]["mem_limit"] = 64 * 1024 * 1024
        value["services"]["mailpit"] = {"mem_limit": 64 * 1024 * 1024}
        value["services"]["tunnel"] = {"mem_limit": 64 * 1024 * 1024}
        validate(value)

        over_budget = copy.deepcopy(value)
        over_budget["services"]["backend"]["mem_limit"] = 768 * 1024 * 1024
        with self.assertRaises(AssertionError):
            validate(over_budget)

    def test_staging_nginx_allows_password_free_entry_and_protects_mailpit(self):
        root = Path(__file__).resolve().parents[2]
        for rel in ("deploy/staging/nginx.conf", "deploy/staging/nginx.dev.conf"):
            text = (root / rel).read_text(encoding="utf-8")
            with self.subTest(config=rel):
                before_mail = text.split("location /__mail/", 1)[0]
                mail_block = text.split("location /__mail/", 1)[1].split("}", 1)[0]
                self.assertNotIn("auth_basic_user_file", before_mail)
                self.assertIn("auth_basic ", mail_block)
                self.assertIn("auth_basic_user_file /run/staging/htpasswd;", mail_block)

    def test_compose_staging_persistent_limits_fit_within_1024_mib(self):
        root = Path(__file__).resolve().parents[2]
        import re
        from validate import CORE_RUNTIME_SERVICES, STAGING_RUNTIME_BUDGET_BYTES, TUNNEL_SERVICES, _mem_limit_bytes

        text = (root / "compose.staging.yaml").read_text(encoding="utf-8")
        limits = {}
        current = None
        for line in text.splitlines():
            svc_match = re.match(r"^  ([a-z0-9-]+):\s*$", line)
            if svc_match:
                current = svc_match.group(1)
                continue
            mem_match = re.match(r"^    mem_limit:\s*(\S+)\s*$", line)
            if current and mem_match:
                limits[current] = _mem_limit_bytes({"mem_limit": mem_match.group(1)})
        for svc in (*CORE_RUNTIME_SERVICES, *TUNNEL_SERVICES):
            self.assertIn(svc, limits, f"Missing persistent mem_limit for {svc}")
        total = sum(limits[svc] for svc in CORE_RUNTIME_SERVICES) + max(
            limits[svc] for svc in TUNNEL_SERVICES
        )
        self.assertLessEqual(total, STAGING_RUNTIME_BUDGET_BYTES)

    def test_deploy_staging_restores_allowlisted_nginx_permissions_and_keeps_secrets_private(self):
        import os
        import subprocess

        root = Path(__file__).resolve().parents[2]
        script = root / "scripts/staging/deploy_staging.sh"
        script_text = script.read_text(encoding="utf-8")

        # Syntax check the shell script itself.
        subprocess.run(["bash", "-n", str(script)], check=True)

        # Verify umask 077 stays active globally and ensure_edge_nginx_permissions
        # is invoked after every git switch (deploy, on_error, and rollback).
        self.assertIn("umask 077", script_text)
        self.assertGreaterEqual(script_text.count('ensure_edge_nginx_permissions "$ROOT_REPO"'), 3)

        # Extract the allowlist + helper function and execute it on a simulated
        # umask 077 checkout containing both Nginx configs and sensitive files.
        start = script_text.index("EDGE_NGINX_PUBLIC_DIRS=(")
        end = script_text.index("\nmode=${1:-}", start)
        helper_block = script_text[start:end]

        with tempfile.TemporaryDirectory() as tmp:
            sim = Path(tmp)
            allowlisted_files = [
                "deploy/staging/nginx.conf",
                "deploy/staging/nginx.dev.conf",
                "deploy/staging/real-ip.conf",
                "deploy/staging/badge.css",
                "deploy/container-host/nginx.conf.template",
            ]
            sensitive_files = [
                ".env.staging",
                ".runtime/staging/htpasswd",
                ".runtime/staging/tunnel_token",
                ".runtime/staging/tls.key",
                "deploy/staging/secret.key",
                "backups/db.dump",
            ]
            for rel in allowlisted_files:
                target = sim / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("# nginx config\n", encoding="utf-8")
                os.chmod(target, 0o600)
            for d in ("deploy", "deploy/staging", "deploy/container-host"):
                os.chmod(sim / d, 0o700)
            for rel in sensitive_files:
                target = sim / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("SECRET\n", encoding="utf-8")
                os.chmod(target, 0o600)
            os.chmod(sim / ".runtime/staging", 0o700)
            os.chmod(sim / "backups", 0o700)

            subprocess.run(
                ["bash", "-Eeuo", "pipefail", "-c", f"umask 077\n{helper_block}\nensure_edge_nginx_permissions \"$1\"", "--", str(sim)],
                check=True,
            )

            # Allowlisted non-sensitive Nginx assets must be readable by unprivileged Edge.
            for d in ("deploy", "deploy/staging", "deploy/container-host"):
                self.assertEqual((sim / d).stat().st_mode & 0o777, 0o755, f"Expected 0755 on {d}")
            for rel in allowlisted_files:
                self.assertEqual((sim / rel).stat().st_mode & 0o777, 0o644, f"Expected 0644 on {rel}")

            # Secrets, credentials, TLS keys, htpasswd, and backups must stay 0600/0700.
            for rel in sensitive_files:
                self.assertEqual((sim / rel).stat().st_mode & 0o777, 0o600, f"Sensitive file {rel} must stay 0600")
            self.assertEqual((sim / ".runtime/staging").stat().st_mode & 0o777, 0o700)
            self.assertEqual((sim / "backups").stat().st_mode & 0o777, 0o700)


if __name__ == "__main__":
    unittest.main()
