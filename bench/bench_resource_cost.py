#!/usr/bin/env python3
"""Reproducible Backend Resource-Cost & Biweekly Lock 503 Verification (Optimization 3.0).

Measures real process CPU-seconds per 1,000 requests, DB query count, response bytes,
and RSS delta across a synthetic student session workload against isolated PostgreSQL,
plus verifies concurrent Biweekly PDF lock contention returns explicit `503 Retry-After`
rather than stacking unbounded WeasyPrint memory.
"""

from __future__ import annotations

import argparse
import json
import os
import resource
import statistics
import sys
import threading
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.local")
os.environ.setdefault("DJANGO_ALLOWED_HOSTS", "testserver,127.0.0.1,localhost")

import django  # noqa: E402

django.setup()

from django.db import connection  # noqa: E402
from django.test import override_settings  # noqa: E402
from django.test.utils import CaptureQueriesContext  # noqa: E402
from django.utils import timezone  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.biweekly.models import BiweeklySnapshot  # noqa: E402
from apps.biweekly.pdf import _weasyprint_render_slot  # noqa: E402


def _proc_cpu_seconds() -> float:
    usage = resource.getrusage(resource.RUSAGE_SELF)
    return float(usage.ru_utime + usage.ru_stime)


def _proc_rss_mib() -> float:
    try:
        for line in Path("/proc/self/status").read_text().splitlines():
            if line.startswith("VmRSS:"):
                return round(int(line.split()[1]) / 1024.0, 2)
    except OSError:
        pass
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def measure_session_cost(client: APIClient, rounds: int = 10) -> dict[str, Any]:
    """Measure real CPU-s, wall time, DB queries, and bytes for a typical student session."""
    session_endpoints = [
        ("learning_dashboard", "/api/v1/learning/dashboard"),
        ("recent_catalog_study", "/api/v1/catalog/workspaces/recent"),
        ("catalog_materials", "/api/v1/catalog/materials"),
        ("review_bank", "/api/v1/review-bank"),
        ("review_queue", "/api/v1/review-queue"),
        ("notifications_summary", "/api/v1/notifications/summary"),
        ("xp_summary", "/api/v1/progression/xp"),
        ("streak_summary", "/api/v1/progression/streak"),
        ("subscriptions_current", "/api/v1/subscriptions/current"),
        ("entitlements_me", "/api/v1/entitlements/me"),
        ("bookmarks", "/api/v1/bookmarks"),
    ]
    # Warm once
    for _, url in session_endpoints:
        client.get(url)

    per_endpoint: dict[str, dict[str, Any]] = {}
    total_reqs = 0
    total_queries = 0
    total_bytes = 0
    rss_before = _proc_rss_mib()
    cpu_before = _proc_cpu_seconds()
    wall_before = time.perf_counter()

    for name, url in session_endpoints:
        latencies: list[float] = []
        q_counts: list[int] = []
        bytes_list: list[int] = []
        ep_cpu_0 = _proc_cpu_seconds()
        for _ in range(rounds):
            with CaptureQueriesContext(connection) as ctx:
                t0 = time.perf_counter()
                resp = client.get(url)
                latencies.append((time.perf_counter() - t0) * 1000.0)
            q_counts.append(len(ctx.captured_queries))
            size = len(getattr(resp, "content", b"") or b"")
            bytes_list.append(size)
            total_reqs += 1
            total_queries += len(ctx.captured_queries)
            total_bytes += size
        ep_cpu = _proc_cpu_seconds() - ep_cpu_0
        per_endpoint[name] = {
            "url": url,
            "queries": int(statistics.median(q_counts)),
            "median_ms": round(statistics.median(latencies), 2),
            "bytes": int(statistics.median(bytes_list)),
            "cpu_s_per_1000": round((ep_cpu / rounds) * 1000.0, 3),
        }

    cpu_elapsed = _proc_cpu_seconds() - cpu_before
    wall_elapsed = time.perf_counter() - wall_before
    rss_after = _proc_rss_mib()

    return {
        "rounds": rounds,
        "requests_per_session": len(session_endpoints),
        "total_requests": total_reqs,
        "cpu_seconds_per_1000_requests": round((cpu_elapsed / total_reqs) * 1000.0, 3),
        "wall_seconds_per_1000_requests": round((wall_elapsed / total_reqs) * 1000.0, 3),
        "queries_per_session": round(total_queries / rounds, 1),
        "queries_per_1000_requests": round((total_queries / total_reqs) * 1000.0, 1),
        "api_kib_per_session": round((total_bytes / rounds) / 1024.0, 2),
        "rss_before_mib": rss_before,
        "rss_after_mib": rss_after,
        "per_endpoint": per_endpoint,
    }


def verify_biweekly_pdf_503_contention(student: User) -> dict[str, Any]:
    """Verify BiweeklyPdfView returns 503 + Retry-After immediately when render slot is busy."""
    from datetime import timedelta

    now = timezone.now()
    created_temp = False
    snapshot = BiweeklySnapshot.objects.filter(user=student, pdf="").first()
    if snapshot is None:
        snapshot = BiweeklySnapshot.objects.create(
            user=student,
            report_type=BiweeklySnapshot.Type.REVIEW,
            period_start=now - timedelta(days=14),
            period_end=now,
            data={"questions": [], "mistake_count": 0},
        )
        created_temp = True

    client = APIClient()
    client.force_authenticate(user=student)
    url = f"/api/v1/biweekly/{snapshot.report_type}/{snapshot.id}/pdf"

    held = threading.Event()
    release = threading.Event()

    def hold_slot() -> None:
        with _weasyprint_render_slot(timeout_seconds=2.0):
            held.set()
            release.wait(timeout=10.0)

    holder = threading.Thread(target=hold_slot, daemon=True)
    holder.start()
    held.wait(timeout=2.0)
    try:
        with override_settings(BIWEEKLY_PDF_LOCK_TIMEOUT_SECONDS=0.15):
            t0 = time.perf_counter()
            resp = client.get(url)
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "status": "PASS" if resp.status_code == 503 and "Retry-After" in resp else "FAIL",
            "http_status": resp.status_code,
            "retry_after": resp.headers.get("Retry-After"),
            "wait_ms": elapsed_ms,
        }
    finally:
        release.set()
        holder.join(timeout=2.0)
        if created_temp:
            snapshot.delete()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rounds", type=int, default=10)
    parser.add_argument("--out", type=str, default="")
    args = parser.parse_args()

    student = (
        User.objects.filter(email__startswith="bench-student-").order_by("email").first()
        or User.objects.filter(is_staff=False, is_active=True).first()
    )
    if student is None:
        raise RuntimeError("No synthetic student found in DB. Run bench/seed_bench_data.py first.")

    client = APIClient()
    client.force_authenticate(user=student)

    report = {
        "session_cost": measure_session_cost(client, rounds=args.rounds),
        "biweekly_pdf_503_check": verify_biweekly_pdf_503_contention(student),
    }
    print(json.dumps(report, indent=2))
    if args.out:
        Path(args.out).write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
