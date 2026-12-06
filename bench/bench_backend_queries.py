#!/usr/bin/env python3
"""Reproducible Backend SQL Query Count, Latency & EXPLAIN (ANALYZE, BUFFERS) Profiler.

Profiles high-traffic Lock-in student and admin read endpoints against an isolated
PostgreSQL instance seeded with synthetic benchmark data. Safe for local/CI use only.
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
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
from django.test.utils import CaptureQueriesContext  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.content.models import LearningObject  # noqa: E402


def _explain_select_queries(queries: list[dict[str, str]], limit: int = 3) -> list[dict[str, Any]]:
    """Run EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) on the slowest SELECT queries."""
    selects = [
        q for q in queries if q["sql"].lstrip().upper().startswith("SELECT ")
    ]
    selects.sort(key=lambda q: float(q.get("time", 0.0)), reverse=True)
    plans: list[dict[str, Any]] = []
    with connection.cursor() as cursor:
        for q in selects[:limit]:
            sql = q["sql"]
            try:
                cursor.execute(f"EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {sql}")
                raw = cursor.fetchone()
                plan_doc = raw[0][0] if raw and isinstance(raw[0], list) else None
                root = plan_doc.get("Plan", {}) if isinstance(plan_doc, dict) else {}
                plans.append(
                    {
                        "sql_preview": sql[:180],
                        "django_time_ms": round(float(q.get("time", 0.0)) * 1000, 2),
                        "exec_ms": round(float(plan_doc.get("Execution Time", 0.0)), 2)
                        if isinstance(plan_doc, dict)
                        else None,
                        "root_node": root.get("Node Type"),
                        "shared_hit": root.get("Shared Hit Blocks"),
                        "shared_read": root.get("Shared Read Blocks"),
                    }
                )
            except Exception as exc:  # noqa: BLE001
                plans.append({"sql_preview": sql[:180], "error": str(exc)[:120]})
    return plans


def profile_endpoint(
    client: APIClient,
    name: str,
    url: str,
    trials: int = 5,
    explain: bool = False,
) -> dict[str, Any]:
    # Warm once so Django resolver / schema / caches reflect steady state
    warm_resp = client.get(url)
    latencies_ms: list[float] = []
    query_counts: list[int] = []
    sql_ms_totals: list[float] = []
    last_queries: list[dict[str, str]] = []
    body_bytes = len(getattr(warm_resp, "content", b"") or b"")

    for _ in range(trials):
        with CaptureQueriesContext(connection) as ctx:
            t0 = time.perf_counter()
            resp = client.get(url)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
        latencies_ms.append(elapsed_ms)
        query_counts.append(len(ctx.captured_queries))
        sql_ms_totals.append(sum(float(q.get("time", 0.0)) * 1000.0 for q in ctx.captured_queries))
        last_queries = list(ctx.captured_queries)
        body_bytes = len(getattr(resp, "content", b"") or b"")

    # Detect duplicate SQL strings within a single request
    sql_hist: dict[str, int] = {}
    for q in last_queries:
        sql_hist[q["sql"]] = sql_hist.get(q["sql"], 0) + 1
    duplicate_queries = sum(c - 1 for c in sql_hist.values() if c > 1)

    p95_idx = min(len(latencies_ms) - 1, int(len(latencies_ms) * 0.95))
    result: dict[str, Any] = {
        "name": name,
        "url": url,
        "status": warm_resp.status_code,
        "body_bytes": body_bytes,
        "query_count": int(statistics.median(query_counts)),
        "duplicate_queries": duplicate_queries,
        "median_ms": round(statistics.median(latencies_ms), 2),
        "p95_ms": round(sorted(latencies_ms)[p95_idx], 2),
        "sql_median_ms": round(statistics.median(sql_ms_totals), 2),
    }
    if explain and connection.vendor == "postgresql":
        result["slowest_plans"] = _explain_select_queries(last_queries, limit=3)
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--trials", type=int, default=5)
    parser.add_argument("--explain", action="store_true")
    parser.add_argument("--out", type=str, default="")
    args = parser.parse_args()

    student = (
        User.objects.filter(email__startswith="bench-student-").order_by("email").first()
        or User.objects.filter(is_staff=False, is_active=True).first()
    )
    admin = (
        User.objects.filter(is_superuser=True).first()
        or User.objects.filter(email__icontains="admin").first()
    )
    if student is None:
        raise RuntimeError("No synthetic student found in DB. Run bench/seed_bench_data.py first.")

    sheet = LearningObject.objects.filter(
        archived_at__isnull=True, published_version__isnull=False
    ).first()

    student_client = APIClient()
    student_client.force_authenticate(user=student)

    student_endpoints: list[tuple[str, str]] = [
        ("learning_dashboard", "/api/v1/learning/dashboard"),
        ("recent_catalog_study", "/api/v1/catalog/workspaces/recent"),
        ("catalog_materials", "/api/v1/catalog/materials"),
        ("learning_objects_100", "/api/v1/learning-objects?page_size=100"),
        ("review_bank", "/api/v1/review-bank"),
        ("review_queue", "/api/v1/review-queue"),
        ("notifications_summary", "/api/v1/notifications/summary"),
        ("notifications_list", "/api/v1/notifications"),
        ("xp_summary", "/api/v1/progression/xp"),
        ("streak_summary", "/api/v1/progression/streak"),
        ("written_exams", "/api/v1/written-exams"),
        ("biweekly_analysis_history", "/api/v1/biweekly/analysis"),
        ("subscriptions_current", "/api/v1/subscriptions/current"),
        ("entitlements_me", "/api/v1/entitlements/me"),
        ("bookmarks", "/api/v1/bookmarks"),
        ("discovery_search", "/api/v1/search?q=sheet"),
        ("study_plan_v3_today", "/api/v1/study-plan/v3/today"),
        ("intelligence_status", "/api/v1/intelligence/status"),
    ]
    if sheet is not None:
        student_endpoints.append(
            ("active_study_availability", f"/api/v1/focus/managed-active-study/sheets/{sheet.id}")
        )

    rows = []
    for name, url in student_endpoints:
        row = profile_endpoint(student_client, name, url, trials=args.trials, explain=args.explain)
        rows.append(row)
        print(
            f"{name:28s} status={row['status']} queries={row['query_count']:3d} "
            f"(dup={row['duplicate_queries']:2d}) med={row['median_ms']:6.2f}ms "
            f"sql={row['sql_median_ms']:6.2f}ms bytes={row['body_bytes']}"
        )

    if admin is not None:
        admin_client = APIClient()
        admin_client.force_authenticate(user=admin)
        for name, url in [
            ("admin_users", "/api/v1/operations/users?page_size=25"),
            ("admin_overview", "/api/v1/operations/dashboards/overview"),
            ("admin_sp3_overview", "/api/v1/operations/admin/study-plan/overview"),
            ("admin_intel_overview", "/api/v1/operations/admin/intelligence/overview"),
        ]:
            row = profile_endpoint(
                admin_client, name, url, trials=args.trials, explain=args.explain
            )
            rows.append(row)
            print(
                f"{name:28s} status={row['status']} queries={row['query_count']:3d} "
                f"(dup={row['duplicate_queries']:2d}) med={row['median_ms']:6.2f}ms "
                f"sql={row['sql_median_ms']:6.2f}ms bytes={row['body_bytes']}"
            )

    if args.out:
        Path(args.out).write_text(json.dumps(rows, indent=2), encoding="utf-8")
        print(f"Wrote SQL profile to {args.out}")


if __name__ == "__main__":
    main()
