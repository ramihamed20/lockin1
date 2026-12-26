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
            ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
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


import re

SHA40_RE = re.compile(r"^[0-9a-f]{40}$")


def verify_sha(actual_sha: str, expected_sha: str, *, mode: str) -> tuple[bool, str]:
    expected = expected_sha.strip()
    if not expected:
        if mode == "release":
            return False, "Missing mandatory --expected-sha in release mode"
        return True, f"optional in fast mode (actual={actual_sha})"
    if not SHA40_RE.match(expected):
        return False, f"Invalid 40-char hex expected SHA: {expected!r}"
    if actual_sha != expected:
        return False, f"SHA mismatch: actual={actual_sha}, expected={expected}"
    return True, f"actual={actual_sha} matches expected={expected}"


def _check_bundle_budget(
    policy: dict[str, Any], *, mode: str = "release", dist_dir: Path | None = None
) -> dict[str, Any]:
    t0 = time.perf_counter()
    dist = dist_dir if dist_dir is not None else (ROOT / "frontend" / "dist")
    if not dist.exists() or not (dist / "index.html").exists():
        status = "deferred" if mode == "fast" else "fail"
        return {
            "id": "perf-bundle-budget",
            "category": "performance",
            "check_type": "runtime",
            "name": "Frontend entry JS/CSS, total gzip & Workbox precache budgets",
            "status": status,
            "deferred_to": "production-quality-gate / frontend" if status == "deferred" else None,
            "severity": "P1",
            "blocking": True,
            "evidence": "frontend/dist not present; build frontend artifacts before evaluating bundle budgets",
            "duration_ms": (time.perf_counter() - t0) * 1000.0,
        }

    assets_dir = dist / "assets"
    index_html = (dist / "index.html").read_text(encoding="utf-8")
    entry_names = sorted(
        set(re.findall(r"""(?:src|href)=["']/?assets/([^"']+\.(?:m?js|css))["']""", index_html))
    )
    entry_js_raw = 0
    entry_js_gz = 0
    entry_css_raw = 0
    entry_css_gz = 0
    for name in entry_names:
        fpath = assets_dir / name
        if not fpath.exists():
            continue
        raw = fpath.read_bytes()
        gz = len(gzip.compress(raw, compresslevel=6))
        if name.endswith(".css"):
            entry_css_raw += len(raw)
            entry_css_gz += gz
        else:
            entry_js_raw += len(raw)
            entry_js_gz += gz

    js_files = list(dist.rglob("*.js")) + list(dist.rglob("*.mjs"))
    css_files = list(dist.rglob("*.css"))
    js_gz = sum(len(gzip.compress(f.read_bytes(), compresslevel=6)) for f in js_files)
    css_gz = sum(len(gzip.compress(f.read_bytes(), compresslevel=6)) for f in css_files)

    precache_bytes = 0
    sw_path = dist / "service-worker.js"
    if sw_path.exists():
        sw_text = sw_path.read_text(encoding="utf-8")
        m = re.search(r'\[\{"revision":[\s\S]*?\}\]', sw_text)
        if m:
            for item in json.loads(m.group(0)):
                rel = item if isinstance(item, str) else item.get("url")
                if rel and (dist / rel).exists():
                    precache_bytes += (dist / rel).stat().st_size

    warn_t = policy["warning_thresholds"]
    reg_b = policy.get("regression_budgets") or {}
    violations: list[str] = []
    if entry_js_raw > float(reg_b.get("entry_js_raw_max_kib", 320.0)) * 1024:
        violations.append(f"entry_js_raw={entry_js_raw/1024:.1f}KiB>{reg_b['entry_js_raw_max_kib']}KiB")
    if entry_js_gz > float(reg_b.get("entry_js_gzip_max_kib", 115.0)) * 1024:
        violations.append(f"entry_js_gz={entry_js_gz/1024:.1f}KiB>{reg_b['entry_js_gzip_max_kib']}KiB")
    if entry_css_raw > float(reg_b.get("entry_css_raw_max_kib", 220.0)) * 1024:
        violations.append(f"entry_css_raw={entry_css_raw/1024:.1f}KiB>{reg_b['entry_css_raw_max_kib']}KiB")
    if entry_css_gz > float(reg_b.get("entry_css_gzip_max_kib", 42.0)) * 1024:
        violations.append(f"entry_css_gz={entry_css_gz/1024:.1f}KiB>{reg_b['entry_css_gzip_max_kib']}KiB")
    if precache_bytes > float(reg_b.get("workbox_precache_max_mib", 1.65)) * 1024 * 1024:
        violations.append(
            f"precache={precache_bytes/1024/1024:.2f}MiB>{reg_b['workbox_precache_max_mib']}MiB"
        )
    if js_gz > int(warn_t["frontend_js_gzip_budget_bytes"]):
        violations.append(f"total_js_gz={js_gz}B>{warn_t['frontend_js_gzip_budget_bytes']}B")
    if css_gz > int(warn_t["frontend_css_gzip_budget_bytes"]):
        violations.append(f"total_css_gz={css_gz}B>{warn_t['frontend_css_gzip_budget_bytes']}B")

    summary_ev = (
        f"entry_js={entry_js_raw/1024:.1f}KiB ({entry_js_gz/1024:.1f}KiB gz), "
        f"entry_css={entry_css_raw/1024:.1f}KiB ({entry_css_gz/1024:.1f}KiB gz), "
        f"precache={precache_bytes/1024/1024:.2f}MiB, total_js_gz={js_gz:,}B, total_css_gz={css_gz:,}B"
    )
    if violations:
        summary_ev = f"BUDGET EXCEEDED: {', '.join(violations)} | {summary_ev}"
    return {
        "id": "perf-bundle-budget",
        "category": "performance",
        "check_type": "runtime",
        "name": "Frontend entry JS/CSS, total gzip & Workbox precache budgets",
        "status": "fail" if violations else "pass",
        "severity": "P1",
        "blocking": True,
        "evidence": summary_ev,
        "duration_ms": (time.perf_counter() - t0) * 1000.0,
    }


def _check_avatar_media_budget(
    policy: dict[str, Any], *, avatars_dir: Path | None = None
) -> dict[str, Any]:
    t0 = time.perf_counter()
    target_dir = avatars_dir if avatars_dir is not None else (ROOT / "frontend" / "public" / "avatars")
    max_kib = float((policy.get("regression_budgets") or {}).get("avatar_webp_max_kib", 15.0))
    files = sorted(target_dir.glob("cat-*.webp")) if target_dir.exists() else []
    oversized = [
        f"{p.name}={p.stat().st_size/1024:.1f}KiB"
        for p in files
        if p.stat().st_size > max_kib * 1024
    ]
    return {
        "id": "perf-avatar-media-budget",
        "category": "performance",
        "check_type": "static",
        "name": f"Avatar WebP size regression budget (<= {max_kib:.1f} KiB)",
        "status": "fail" if (oversized or not files) else "pass",
        "severity": "P2",
        "blocking": True,
        "evidence": (
            f"Oversized avatars: {', '.join(oversized)}"
            if oversized
            else (
                f"Verified {len(files)} avatar WebP assets all <= {max_kib:.1f} KiB"
                if files
                else f"No avatar WebP assets found in {target_dir}"
            )
        ),
        "duration_ms": (time.perf_counter() - t0) * 1000.0,
    }


def _check_pwa_manifest(*, mode: str = "release") -> dict[str, Any]:
    t0 = time.perf_counter()
    manifest = ROOT / "frontend" / "dist" / "manifest.webmanifest"
    sw = ROOT / "frontend" / "dist" / "service-worker.js"
    if not manifest.exists():
        status = "deferred" if mode == "fast" else "fail"
        return {
            "id": "pwa-manifest-sw",
            "category": "pwa",
            "check_type": "runtime",
            "name": "PWA Web App Manifest & Service Worker build check",
            "status": status,
            "deferred_to": "production-quality-gate / frontend" if status == "deferred" else None,
            "severity": "P1",
            "blocking": True,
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
        "check_type": "runtime",
        "name": "PWA Web App Manifest & Service Worker build check",
        "status": "pass" if ok else "fail",
        "severity": "P1",
        "blocking": True,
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
            "check_type": "static",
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
            "check_type": "static",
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


def compute_scores(
    checks: list[dict[str, Any]],
    policy: dict[str, Any],
    *,
    mode: str = "release",
    sha_verified: bool = True,
) -> tuple[dict[str, Any], float, str, dict[str, Any]]:
    weights = policy["methodology"]["weights"]
    categories: dict[str, Any] = {}
    for cat in weights:
        cat_checks = [c for c in checks if c["category"] == cat]
        passed = sum(1 for c in cat_checks if c["status"] == "pass")
        failed = sum(1 for c in cat_checks if c["status"] == "fail")
        warned = sum(1 for c in cat_checks if c["status"] == "warn")
        skipped = sum(1 for c in cat_checks if c["status"] == "skip")
        deferred = sum(1 for c in cat_checks if c["status"] == "deferred")
        unavailable = sum(1 for c in cat_checks if c["status"] == "unavailable")
        unsupported = sum(1 for c in cat_checks if c["status"] == "unsupported")
        evaluated = passed + failed + warned
        total_cat = len(cat_checks)
        applicable = evaluated + skipped + deferred + unavailable
        pass_rate = round(((passed + 0.5 * warned) / evaluated) * 100.0, 1) if evaluated else None
        coverage = round((evaluated / total_cat) * 100.0, 1) if total_cat else 0.0
        if evaluated == 0:
            score = None
            status = "deferred" if deferred > 0 else "unavailable"
        else:
            # Penalize unexecuted checks in the denominator so skipping/deferring
            # cannot inflate a category score to 100.0.
            score = round(((passed + 0.5 * warned) / applicable) * 100.0, 1)
            if failed > 0:
                status = "fail"
            elif warned > 0 or skipped > 0 or deferred > 0 or unavailable > 0:
                status = "warn"
            else:
                status = "pass"
        categories[cat] = {
            "score": score,
            "pass_rate": pass_rate,
            "execution_coverage": coverage,
            "status": status,
            "passed": passed,
            "failed": failed,
            "warned": warned,
            "skipped": skipped,
            "deferred": deferred,
            "unavailable": unavailable,
            "unsupported": unsupported,
        }

    # Include ALL configured category weights in the denominator so incomplete
    # coverage (missing/deferred/unavailable categories) can never produce 100/100.
    weighted_num = 0.0
    weighted_den = sum(float(w) for w in weights.values())
    for cat, w in weights.items():
        s = categories[cat]["score"]
        if isinstance(s, (int, float)):
            weighted_num += s * float(w)
    overall = round(weighted_num / weighted_den, 1) if weighted_den > 0 else 0.0

    total_checks = len(checks)
    total_evaluated = sum(1 for c in checks if c["status"] in ("pass", "warn", "fail"))
    total_passed = sum(1 for c in checks if c["status"] == "pass")
    total_warned = sum(1 for c in checks if c["status"] == "warn")
    overall_pass_rate = (
        round(((total_passed + 0.5 * total_warned) / total_evaluated) * 100.0, 1)
        if total_evaluated
        else 0.0
    )
    overall_coverage = round((total_evaluated / total_checks) * 100.0, 1) if total_checks else 0.0

    blocking_failed = any(c["blocking"] and c["status"] == "fail" for c in checks)
    blocking_unexecuted = any(
        c["blocking"] and c["status"] in ("skip", "deferred", "unavailable", "unsupported")
        for c in checks
    )
    any_non_pass = any(c["status"] != "pass" for c in checks)

    if blocking_failed or not sha_verified:
        gate_status = "fail"
        readiness = "blocked"
    elif mode == "release" and blocking_unexecuted:
        # Release gate MUST fail if any mandatory check was skipped, deferred, or unavailable.
        gate_status = "fail"
        readiness = "incomplete_release_evidence"
    elif blocking_unexecuted or any_non_pass:
        gate_status = "warn"
        readiness = "fast_ci_partial" if mode == "fast" else "warn"
    else:
        gate_status = "pass"
        readiness = "release_ready" if mode == "release" else "fast_ci_verified"

    summary = {
        "mode": mode,
        "readiness": readiness,
        "sha_verified": sha_verified,
        "pass_rate": overall_pass_rate,
        "execution_coverage": overall_coverage,
        "total_checks": total_checks,
        "evaluated_checks": total_evaluated,
        "runtime_checks": sum(1 for c in checks if c.get("check_type", "runtime") == "runtime"),
        "static_checks": sum(1 for c in checks if c.get("check_type") == "static"),
        "deferred_checks": sum(1 for c in checks if c["status"] == "deferred"),
        "skipped_checks": sum(1 for c in checks if c["status"] == "skip"),
        "unavailable_checks": sum(1 for c in checks if c["status"] == "unavailable"),
        "unsupported_checks": sum(1 for c in checks if c["status"] == "unsupported"),
    }
    return categories, overall, gate_status, summary


def write_markdown_report(report: dict[str, Any], path: Path) -> None:
    summary = report.get("summary") or {}
    lines = [
        f"# Lock-in Unified Quality Gate Report — {report['release']}",
        "",
        f"- **Generated:** `{report['generated_at']}`",
        f"- **Git SHA:** `{report['git_sha']}` (SHA Verified: `{summary.get('sha_verified', True)}`)",
        f"- **Mode / Readiness:** `{summary.get('mode', 'release')}` / **{summary.get('readiness', report['gate_status']).upper()}**",
        f"- **Overall Score:** **{report['overall_score']}/100** | **Pass Rate (Evaluated):** `{summary.get('pass_rate', 0.0)}%` | **Execution Coverage:** `{summary.get('execution_coverage', 0.0)}%`",
        f"- **Gate Status:** **{report['gate_status'].upper()}**",
        f"- **Duration:** `{report['duration_seconds']:.1f}s`",
        "",
        "## Category Scores",
        "",
        "| Category | Score | Pass Rate | Coverage | Status | Passed | Failed | Warned | Deferred/Skipped/Unavail |",
        "|---|---:|---:|---:|---|---:|---:|---:|---:|",
    ]
    for cat, st in report["categories"].items():
        score = f"{st['score']:.1f}" if isinstance(st["score"], (int, float)) else "N/A"
        pr = f"{st['pass_rate']:.1f}%" if isinstance(st.get("pass_rate"), (int, float)) else "N/A"
        cov = f"{st.get('execution_coverage', 0.0):.1f}%"
        unexec = st.get("deferred", 0) + st.get("skipped", 0) + st.get("unavailable", 0) + st.get("unsupported", 0)
        lines.append(
            f"| {cat.replace('_', ' ').title()} | {score} | {pr} | {cov} | {st['status'].upper()} | "
            f"{st['passed']} | {st['failed']} | {st['warned']} | {unexec} |"
        )
    lines.extend(
        [
            "",
            "## Detailed Checks",
            "",
            "| ID | Category | Type | Check | Status | Severity | Blocking | Evidence |",
            "|---|---|---|---|---|---|---|---|",
        ]
    )
    for c in report["checks"]:
        ev = str(c.get("evidence", "")).replace("|", "\\|").replace("\n", " ")[:180]
        if c.get("deferred_to"):
            ev = f"[Deferred to {c['deferred_to']}] {ev}"[:180]
        ctype = str(c.get("check_type", "runtime")).upper()
        lines.append(
            f"| `{c['id']}` | {c['category']} | {ctype} | {c['name']} | {c['status'].upper()} | "
            f"{c['severity']} | {'Yes' if c['blocking'] else 'No'} | {ev} |"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Lock-in Quality Gate")
    parser.add_argument("--python", default=os.environ.get("LOCKIN_PYTHON", sys.executable))
    parser.add_argument("--mode", choices=("fast", "release"), default="release")
    parser.add_argument("--expected-sha", default=os.environ.get("LOCKIN_EXPECTED_SHA", ""))
    parser.add_argument("--image-digest", default=os.environ.get("LOCKIN_IMAGE_DIGEST", ""))
    parser.add_argument("--skip-pytest", action="store_true")
    parser.add_argument("--skip-frontend", action="store_true")
    args = parser.parse_args()

    t_start = time.perf_counter()
    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    actual_sha = _git_sha()
    expected_sha = args.expected_sha.strip()
    sha_verified, sha_evidence = verify_sha(actual_sha, expected_sha, mode=args.mode)
    checks: list[dict[str, Any]] = []

    if expected_sha or args.mode == "release":
        checks.append(
            {
                "id": "rel-commit-sha-match",
                "category": "security",
                "check_type": "runtime",
                "name": "Evidence commit SHA matches target release commit",
                "status": "pass" if sha_verified else "fail",
                "severity": "P0",
                "blocking": True,
                "evidence": sha_evidence,
                "duration_ms": 0.0,
            }
        )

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
                "check_type": "runtime",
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
            "check_type": "runtime",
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
            "check_type": "runtime",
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
            "check_type": "runtime",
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
                "check_type": "runtime",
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
                "check_type": "runtime",
                "name": "Backend security boundaries, public_site & AI Agent Readiness pytest",
                "status": "deferred" if args.mode == "fast" else "skip",
                "deferred_to": "production-quality-gate / backend" if args.mode == "fast" else None,
                "severity": "P0",
                "blocking": True,
                "evidence": "Deferred to PostgreSQL backend CI job" if args.mode == "fast" else "Skipped via --skip-pytest",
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
                "check_type": "runtime",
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
                "check_type": "runtime",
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
                "check_type": "runtime",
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
                    "check_type": "runtime",
                    "name": name,
                    "status": "deferred" if args.mode == "fast" else "skip",
                    "deferred_to": "production-quality-gate / frontend" if args.mode == "fast" else None,
                    "severity": sev,
                    "blocking": True,
                    "evidence": "Deferred to frontend CI job" if args.mode == "fast" else "Skipped via --skip-frontend",
                    "duration_ms": 0.0,
                }
            )

    # 6. Performance bundle & avatar media budgets, PWA manifest, SEO & AI static checks
    checks.append(_check_bundle_budget(policy, mode=args.mode))
    checks.append(_check_avatar_media_budget(policy))
    checks.append(_check_pwa_manifest(mode=args.mode))
    checks.extend(_check_seo_and_ai_static())

    categories, overall, gate_status, summary = compute_scores(
        checks, policy, mode=args.mode, sha_verified=sha_verified
    )
    report = {
        "schema_version": "1.2.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "release": policy["release"],
        "git_sha": actual_sha,
        "image_digest": args.image_digest.strip() or None,
        "overall_score": overall,
        "gate_status": gate_status,
        "summary": summary,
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

    print(
        f"Quality Gate ({args.mode}): {gate_status.upper()} | Readiness: {summary['readiness']} | "
        f"Score: {overall}/100 | Pass Rate: {summary['pass_rate']}% | Coverage: {summary['execution_coverage']}% | "
        f"Report: {md_path}"
    )
    return 1 if gate_status == "fail" else 0


if __name__ == "__main__":
    raise SystemExit(main())
