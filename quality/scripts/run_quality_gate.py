#!/usr/bin/env python3
"""Unified Lock-in Quality Gate runner.

Executes real internal quality checks, evaluates results against
quality/config/gate-policy.json, emits structured JSON + Markdown reports under
quality/reports/, and regenerates the private static HTML dashboard.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
POLICY_PATH = ROOT / "quality" / "config" / "gate-policy.json"
REPORTS_DIR = ROOT / "quality" / "reports"


def _git_sha() -> str:
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True
        ).strip()
    except Exception:
        return "unknown"


def _run(
    cmd: list[str],
    *,
    cwd: Path = ROOT,
    env: dict[str, str] | None = None,
    timeout: int = 180,
) -> tuple[int, str, float]:
    t0 = time.perf_counter()
    merged_env = dict(os.environ)
    if env:
        merged_env.update(env)
    try:
        proc = subprocess.run(
            cmd,
            cwd=cwd,
            env=merged_env,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        dt_ms = (time.perf_counter() - t0) * 1000.0
        output = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
        return proc.returncode, output, dt_ms
    except Exception as exc:
        dt_ms = (time.perf_counter() - t0) * 1000.0
        return 1, str(exc), dt_ms


def _check_bundle_budget(policy: dict[str, Any]) -> dict[str, Any]:
    t0 = time.perf_counter()
    dist = ROOT / "frontend" / "dist"
    if not dist.exists():
        return {
            "id": "perf-bundle-budget",
            "category": "performance",
            "name": "Frontend JS/CSS gzip bundle budget",
            "status": "skip",
            "severity": "P2",
            "blocking": False,
            "evidence": "frontend/dist not present; run `pnpm build` first",
            "duration_ms": (time.perf_counter() - t0) * 1000.0,
        }
    js_files = list(dist.rglob("*.js")) + list(dist.rglob("*.mjs"))
    css_files = list(dist.rglob("*.css"))
    js_gz = sum(len(gzip.compress(f.read_bytes(), compresslevel=6)) for f in js_files)
    css_gz = sum(len(gzip.compress(f.read_bytes(), compresslevel=6)) for f in css_files)
    warn_t = policy["warning_thresholds"]
    js_ok = js_gz <= int(warn_t["frontend_js_gzip_budget_bytes"])
    css_ok = css_gz <= int(warn_t["frontend_css_gzip_budget_bytes"])
    return {
        "id": "perf-bundle-budget",
        "category": "performance",
        "name": "Frontend JS/CSS gzip bundle budget",
        "status": "pass" if (js_ok and css_ok) else "warn",
        "severity": "P2",
        "blocking": False,
        "evidence": f"JS gzip={js_gz:,} B (budget {warn_t['frontend_js_gzip_budget_bytes']:,} B), CSS gzip={css_gz:,} B (budget {warn_t['frontend_css_gzip_budget_bytes']:,} B)",
        "duration_ms": (time.perf_counter() - t0) * 1000.0,
    }


def _check_pwa_manifest() -> dict[str, Any]:
    t0 = time.perf_counter()
    manifest = ROOT / "frontend" / "dist" / "manifest.webmanifest"
    sw = ROOT / "frontend" / "dist" / "service-worker.js"
    if not manifest.exists():
        return {
            "id": "pwa-manifest-sw",
            "category": "pwa",
            "name": "PWA Web App Manifest & Service Worker build check",
            "status": "skip",
            "severity": "P2",
            "blocking": False,
            "evidence": "frontend/dist/manifest.webmanifest not built yet",
            "duration_ms": (time.perf_counter() - t0) * 1000.0,
        }
    data = json.loads(manifest.read_text(encoding="utf-8"))
    icons = data.get("icons") or []
    has_maskable = any("maskable" in str(i.get("purpose", "")) for i in icons)
    ok = bool(data.get("name")) and bool(data.get("display") == "standalone") and has_maskable and sw.exists()
    return {
        "id": "pwa-manifest-sw",
        "category": "pwa",
        "name": "PWA Web App Manifest & Service Worker build check",
        "status": "pass" if ok else "warn",
        "severity": "P2",
        "blocking": False,
        "evidence": f"name={data.get('name')!r}, display={data.get('display')!r}, icons={len(icons)}, maskable={has_maskable}, sw_exists={sw.exists()}",
        "duration_ms": (time.perf_counter() - t0) * 1000.0,
    }


def _check_seo_and_ai_static() -> list[dict[str, Any]]:
    checks: list[dict[str, Any]] = []
    t0 = time.perf_counter()
    robots = ROOT / "frontend" / "public" / "robots.txt"
    sitemap = ROOT / "frontend" / "public" / "sitemap.xml"
    llms = ROOT / "frontend" / "public" / "llms.txt"
    seo_ok = robots.exists() and sitemap.exists() and llms.exists()
    checks.append(
        {
            "id": "seo-public-files",
            "category": "seo",
            "name": "Public SEO & discovery files present (robots.txt, sitemap.xml, llms.txt)",
            "status": "pass" if seo_ok else "fail",
            "severity": "P2",
            "blocking": True,
            "evidence": f"robots.txt={robots.exists()}, sitemap.xml={sitemap.exists()}, llms.txt={llms.exists()}",
            "duration_ms": (time.perf_counter() - t0) * 1000.0,
        }
    )

    t1 = time.perf_counter()
    webmcp = ROOT / "frontend" / "src" / "lib" / "webmcp.js"
    agent_discovery = ROOT / "backend" / "apps" / "public_site" / "agent_discovery.py"
    agent_search = ROOT / "backend" / "apps" / "public_site" / "agent_search.py"
    agent_skills = ROOT / "backend" / "apps" / "public_site" / "agent_skills.py"
    mcp_server = ROOT / "backend" / "apps" / "public_site" / "mcp_server.py"
    ai_ok = all(p.exists() for p in (webmcp, agent_discovery, agent_search, agent_skills, mcp_server))
    checks.append(
        {
            "id": "ai-agent-readiness-artifacts",
            "category": "ai_agent_readiness",
            "name": "Canonical AI Agent Readiness stack (Discovery, Search, Skills, MCP, WebMCP)",
            "status": "pass" if ai_ok else "fail",
            "severity": "P2",
            "blocking": True,
            "evidence": (
                f"agent_discovery.py={agent_discovery.exists()}, "
                f"agent_search.py={agent_search.exists()}, "
                f"agent_skills.py={agent_skills.exists()}, "
                f"mcp_server.py={mcp_server.exists()}, "
                f"webmcp.js={webmcp.exists()}"
            ),
            "duration_ms": (time.perf_counter() - t1) * 1000.0,
        }
    )
    return checks


def compute_scores(checks: list[dict[str, Any]], policy: dict[str, Any]) -> tuple[dict[str, Any], float, str]:
    weights = policy["methodology"]["weights"]
    categories: dict[str, Any] = {}
    for cat in weights:
        cat_checks = [c for c in checks if c["category"] == cat]
        passed = sum(1 for c in cat_checks if c["status"] == "pass")
        failed = sum(1 for c in cat_checks if c["status"] == "fail")
        warned = sum(1 for c in cat_checks if c["status"] == "warn")
        skipped = sum(1 for c in cat_checks if c["status"] == "skip")
        unsupported = sum(1 for c in cat_checks if c["status"] == "unsupported")
        evaluated = passed + failed + warned
        applicable = evaluated + skipped
        if evaluated == 0:
            score = None
            status = "unavailable"
        else:
            # Account for skipped checks in the denominator so skipping checks
            # cannot inflate a category score to 100.0 or produce a false pass.
            score = round(((passed + 0.5 * warned) / applicable) * 100.0, 1)
            if failed > 0:
                status = "fail"
            elif warned > 0 or skipped > 0:
                status = "warn"
            else:
                status = "pass"
        categories[cat] = {
            "score": score,
            "status": status,
            "passed": passed,
            "failed": failed,
            "warned": warned,
            "skipped": skipped,
            "unsupported": unsupported,
        }

    weighted_num = 0.0
    weighted_den = 0.0
    for cat, w in weights.items():
        s = categories[cat]["score"]
        if isinstance(s, (int, float)):
            weighted_num += s * float(w)
            weighted_den += float(w)
    overall = round(weighted_num / weighted_den, 1) if weighted_den > 0 else 0.0

    blocking_failed = any(c["blocking"] and c["status"] == "fail" for c in checks)
    blocking_skipped = any(c["blocking"] and c["status"] == "skip" for c in checks)
    any_warn = any(c["status"] in ("warn", "fail", "skip") for c in checks)
    if blocking_failed:
        gate_status = "fail"
    elif blocking_skipped or any_warn:
        gate_status = "warn"
    else:
        gate_status = "pass"
    return categories, overall, gate_status


def write_markdown_report(report: dict[str, Any], path: Path) -> None:
    lines = [
        f"# Lock-in Unified Quality Gate Report — {report['release']}",
        "",
        f"- **Generated:** `{report['generated_at']}`",
        f"- **Git SHA:** `{report['git_sha']}`",
        f"- **Overall Score:** **{report['overall_score']}/100**",
        f"- **Gate Status:** **{report['gate_status'].upper()}**",
        f"- **Duration:** `{report['duration_seconds']:.1f}s`",
        "",
        "## Category Scores",
        "",
        "| Category | Score | Status | Passed | Failed | Warned | Skipped/Unsupported |",
        "|---|---:|---|---:|---:|---:|---:|",
    ]
    for cat, st in report["categories"].items():
        score = f"{st['score']:.1f}" if isinstance(st["score"], (int, float)) else "N/A"
        lines.append(
            f"| {cat.replace('_', ' ').title()} | {score} | {st['status'].upper()} | "
            f"{st['passed']} | {st['failed']} | {st['warned']} | {st['skipped'] + st['unsupported']} |"
        )
    lines.extend(
        [
            "",
            "## Detailed Checks",
            "",
            "| ID | Category | Check | Status | Severity | Blocking | Evidence |",
            "|---|---|---|---|---|---|---|",
        ]
    )
    for c in report["checks"]:
        ev = str(c.get("evidence", "")).replace("|", "\\|").replace("\n", " ")[:180]
        lines.append(
            f"| `{c['id']}` | {c['category']} | {c['name']} | {c['status'].upper()} | "
            f"{c['severity']} | {'Yes' if c['blocking'] else 'No'} | {ev} |"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Lock-in Quality Gate")
    parser.add_argument("--python", default=os.environ.get("LOCKIN_PYTHON", sys.executable))
    parser.add_argument("--skip-pytest", action="store_true")
    parser.add_argument("--skip-frontend", action="store_true")
    args = parser.parse_args()

    t_start = time.perf_counter()
    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    checks: list[dict[str, Any]] = []

    # 1. Workflow supply-chain & security admission tests
    for script, cid, name in [
        ("test_delivery.py", "sec-workflow-supply-chain", "GitHub Actions SHA pinning & least-privilege permissions"),
        ("test_admission.py", "sec-admission-policy", "Private security admission policy"),
        ("test_local_gate.py", "sec-local-gate", "Security local gate checks"),
    ]:
        rc, out, ms = _run([sys.executable, "-m", "unittest", "discover", "-s", "scripts/security", "-p", script])
        last = out.splitlines()[-1] if out else ""
        checks.append(
            {
                "id": cid,
                "category": "security",
                "name": name,
                "status": "pass" if rc == 0 else "fail",
                "severity": "P0" if script == "test_delivery.py" else "P1",
                "blocking": True,
                "evidence": last or f"exit={rc}",
                "duration_ms": ms,
            }
        )

    # 2. Backend Ruff & Mypy & Django check
    rc, out, ms = _run([args.python, "-m", "ruff", "check", "."], cwd=ROOT / "backend")
    checks.append(
        {
            "id": "be-ruff-lint",
            "category": "testing_and_api",
            "name": "Backend Ruff lint (including flake8-bandit S rules)",
            "status": "pass" if rc == 0 else "fail",
            "severity": "P2",
            "blocking": True,
            "evidence": (out.splitlines()[-1] if out else "All checks passed"),
            "duration_ms": ms,
        }
    )

    rc, out, ms = _run(
        [args.python, "manage.py", "check"],
        cwd=ROOT / "backend",
        env={"DJANGO_SETTINGS_MODULE": "config.settings.test"},
    )
    checks.append(
        {
            "id": "be-django-check",
            "category": "testing_and_api",
            "name": "Django system check",
            "status": "pass" if rc == 0 else "fail",
            "severity": "P1",
            "blocking": True,
            "evidence": (out.splitlines()[-1] if out else f"exit={rc}"),
            "duration_ms": ms,
        }
    )

    # 3. OpenAPI schema regression ratchet
    rc, out, ms = _run(
        [sys.executable, str(ROOT / "quality" / "scripts" / "check_openapi_schema.py")],
        env={"LOCKIN_PYTHON": args.python},
    )
    checks.append(
        {
            "id": "api-openapi-ratchet",
            "category": "testing_and_api",
            "name": "OpenAPI schema regression ratchet (drf-spectacular)",
            "status": "pass" if rc == 0 else "fail",
            "severity": "P1",
            "blocking": True,
            "evidence": out.replace("\n", " ")[:180],
            "duration_ms": ms,
        }
    )

    # 4. Backend targeted security + AI readiness pytest (when Postgres is available)
    if not args.skip_pytest:
        rc, out, ms = _run(
            [
                args.python,
                "-m",
                "pytest",
                "--reuse-db",
                "-q",
                "--no-cov",
                "apps/public_site/tests/",
                "platform_core/tests/test_security_regression_gate.py",
            ],
            cwd=ROOT / "backend",
            env={
                "DJANGO_SETTINGS_MODULE": "config.settings.test",
                "POSTGRES_DB": os.environ.get("POSTGRES_DB", "lockin_test"),
                "POSTGRES_USER": os.environ.get("POSTGRES_USER", "lockin_owner"),
                "POSTGRES_PASSWORD": os.environ.get("POSTGRES_PASSWORD", "ci-owner-password"),
                "POSTGRES_HOST": os.environ.get("POSTGRES_HOST", "127.0.0.1"),
                "POSTGRES_PORT": os.environ.get("POSTGRES_PORT", "5432"),
            },
            timeout=240,
        )
        summary = out.splitlines()[-1] if out else f"exit={rc}"
        checks.append(
            {
                "id": "sec-ai-pytest-regression",
                "category": "security",
                "name": "Backend security boundaries, public_site & AI Agent Readiness pytest",
                "status": "pass" if rc == 0 else "fail",
                "severity": "P0",
                "blocking": True,
                "evidence": summary,
                "duration_ms": ms,
            }
        )
    else:
        checks.append(
            {
                "id": "sec-ai-pytest-regression",
                "category": "security",
                "name": "Backend security boundaries, public_site & AI Agent Readiness pytest",
                "status": "skip",
                "severity": "P0",
                "blocking": True,
                "evidence": "Skipped via --skip-pytest",
                "duration_ms": 0.0,
            }
        )

    # 5. Frontend lint (includes eslint-plugin-jsx-a11y), typecheck, audit, unit tests
    if not args.skip_frontend:
        rc, out, ms = _run(["bash", "-c", "pnpm lint"], cwd=ROOT / "frontend")
        checks.append(
            {
                "id": "fe-eslint-a11y",
                "category": "accessibility",
                "name": "Frontend ESLint + jsx-a11y (zero warnings)",
                "status": "pass" if rc == 0 else "fail",
                "severity": "P2",
                "blocking": True,
                "evidence": "0 errors, 0 warnings" if rc == 0 else out.splitlines()[-1],
                "duration_ms": ms,
            }
        )

        rc, out, ms = _run(["bash", "-c", "pnpm typecheck"], cwd=ROOT / "frontend")
        checks.append(
            {
                "id": "fe-typecheck",
                "category": "testing_and_api",
                "name": "Frontend TypeScript checks",
                "status": "pass" if rc == 0 else "fail",
                "severity": "P1",
                "blocking": True,
                "evidence": "tsc passed" if rc == 0 else out.splitlines()[-1],
                "duration_ms": ms,
            }
        )

        rc, out, ms = _run(["bash", "scripts/ci/pnpm-audit.sh"], cwd=ROOT)
        checks.append(
            {
                "id": "sec-pnpm-audit",
                "category": "security",
                "name": "Frontend dependency audit (high/critical)",
                "status": "pass" if rc == 0 else "fail",
                "severity": "P0",
                "blocking": True,
                "evidence": out.splitlines()[-1] if out else f"exit={rc}",
                "duration_ms": ms,
            }
        )
    else:
        for cid, cat, name, sev in [
            ("fe-eslint-a11y", "accessibility", "Frontend ESLint + jsx-a11y (zero warnings)", "P2"),
            ("fe-typecheck", "testing_and_api", "Frontend TypeScript checks", "P1"),
            ("sec-pnpm-audit", "security", "Frontend dependency audit (high/critical)", "P0"),
        ]:
            checks.append(
                {
                    "id": cid,
                    "category": cat,
                    "name": name,
                    "status": "skip",
                    "severity": sev,
                    "blocking": True,
                    "evidence": "Skipped via --skip-frontend",
                    "duration_ms": 0.0,
                }
            )

    # 6. Performance bundle budget, PWA manifest, SEO & AI static checks
    checks.append(_check_bundle_budget(policy))
    checks.append(_check_pwa_manifest())
    checks.extend(_check_seo_and_ai_static())

    categories, overall, gate_status = compute_scores(checks, policy)
    report = {
        "schema_version": "1.0.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "release": policy["release"],
        "git_sha": _git_sha(),
        "overall_score": overall,
        "gate_status": gate_status,
        "duration_seconds": round(time.perf_counter() - t_start, 2),
        "categories": categories,
        "checks": checks,
    }

    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    json_path = REPORTS_DIR / "latest-report.json"
    md_path = REPORTS_DIR / "latest-report.md"
    html_path = REPORTS_DIR / "dashboard.html"

    json_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    write_markdown_report(report, md_path)
    _run([sys.executable, str(ROOT / "quality" / "scripts" / "generate_dashboard.py"), str(json_path), str(html_path)])

    print(f"Quality Gate: {gate_status.upper()} | Overall Score: {overall}/100 | Report: {md_path}")
    return 1 if gate_status == "fail" else 0


if __name__ == "__main__":
    raise SystemExit(main())
