#!/usr/bin/env python3
"""Production-Equivalent Integrated HTTP Load Benchmark for Lock-in Intelligence.

Runs against real Gunicorn (multi-worker/multi-thread WSGI) + real PostgreSQL 18 +
real background `run_operations_scheduler` worker process concurrently.

Stages:
1. Seed synthetic dataset on dedicated `lockin_bench` PG18 DB:
   - 200 full-subscriber students with real Django DB session cookies + CSRF tokens
   - 10 published CanonicalConcepts + verified ContentAnchors
   - 1 real 512 KB PDF ManagedFile linked to a published LearningObjectAsset
   - 300 published MCQ Questions anchored to the 10 concepts
2. Stage A — Interleaved A/B Real HTTP Answer-Write Regression Gate:
   - 6 alternating blocks (OFF, ON, OFF, ON, OFF, ON) x 40 requests = 120 OFF + 120 ON
   - Real HTTP POST /api/v1/catalog/sheets/<sheet_id>/questions/<qid>/answer
   - Reconciles PG checkpoint/autovacuum variance and measures exact p95 delta (<= 10% gate)
3. Stage B — Production-Equivalent Integrated Concurrency Ramp (20 -> 100 -> 200 clients):
   - All P1 + P2 flags ON
   - Real Gunicorn HTTP server + real background scheduler process running concurrently
   - Realistic traffic mix across:
     * MCQ answer writes (POST /api/v1/catalog/sheets/<sheet_id>/questions/<qid>/answer)
     * MCQ retry writes (POST /api/v1/catalog/sheets/<sheet_id>/questions/<qid>/retry)
     * Real PDF Range streaming (GET /api/v1/files/<file_id>/view with Range: bytes=0-65535)
     * 4D Memory read (GET /api/v1/intelligence/memory)
     * Decision Engine recommendations (GET /api/v1/intelligence/recommendations?limit=6)
     * Unified Starmo/Starsea context (GET /api/v1/intelligence/starmo/context?active_activity=idle)
4. Saves complete raw JSON telemetry to `bench/results/intelligence_final_acceptance_benchmark.json`.
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import json
import math
import os
import random
import shutil
import statistics
import subprocess
import sys
import time
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

import urllib3

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
RESULTS_PATH = (
    REPO_ROOT / "bench" / "results" / "intelligence_final_acceptance_benchmark.json"
)
DEFAULT_DB_URL = os.environ.get(
    "BENCH_DATABASE_URL",
    "postgres://lockin:lockin_test_pw@127.0.0.1:54329/lockin_bench",
)
GUNICORN_PORT = int(os.environ.get("BENCH_GUNICORN_PORT", "8019"))
BASE_URL = f"http://127.0.0.1:{GUNICORN_PORT}"


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = (len(s) - 1) * (pct / 100.0)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return round(s[lo], 2)
    return round(s[lo] + (s[hi] - s[lo]) * (idx - lo), 2)


def summarize_latencies(latencies_ms: list[float]) -> dict[str, float | int]:
    if not latencies_ms:
        return {"count": 0, "p50_ms": 0.0, "p95_ms": 0.0, "p99_ms": 0.0, "mean_ms": 0.0}
    return {
        "count": len(latencies_ms),
        "p50_ms": percentile(latencies_ms, 50),
        "p95_ms": percentile(latencies_ms, 95),
        "p99_ms": percentile(latencies_ms, 99),
        "mean_ms": round(statistics.mean(latencies_ms), 2),
        "max_ms": round(max(latencies_ms), 2),
    }


def get_proc_rss_mb(pid: int) -> float:
    """Sum VmRSS across parent + direct children in MB."""
    total_kb = 0
    pids = [pid]
    try:
        children_path = Path(f"/proc/{pid}/task/{pid}/children")
        if children_path.exists():
            pids.extend(
                int(x) for x in children_path.read_text().split() if x.isdigit()
            )
    except Exception:
        pass
    for p in set(pids):
        try:
            for line in Path(f"/proc/{p}/status").read_text().splitlines():
                if line.startswith("VmRSS:"):
                    total_kb += int(line.split()[1])
                    break
        except Exception:
            pass
    return round(total_kb / 1024.0, 1)


def get_pg_docker_stats() -> dict[str, str]:
    try:
        out = subprocess.check_output(
            [
                "docker",
                "stats",
                "--no-stream",
                "--format",
                "{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}",
                "lockin-pg18-test",
            ],
            text=True,
            timeout=5,
        ).strip()
        parts = out.split("|")
        return {
            "cpu_percent": parts[0] if len(parts) > 0 else "n/a",
            "mem_usage": parts[1] if len(parts) > 1 else "n/a",
            "mem_percent": parts[2] if len(parts) > 2 else "n/a",
        }
    except Exception as exc:
        return {"error": str(exc)}


def setup_django() -> None:
    os.environ["DATABASE_URL"] = DEFAULT_DB_URL
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.local")
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))
    import django

    django.setup()


def set_intelligence_flags(enabled: bool) -> None:
    from apps.intelligence.flags import (
        ALL_FLAG_KEYS,
        bump_shared_flag_epoch,
        clear_flag_cache,
    )
    from apps.system_configuration.models import ConfigurationEntry

    for key in ALL_FLAG_KEYS:
        ConfigurationEntry.objects.update_or_create(
            key=key, defaults={"value": enabled}
        )
    clear_flag_cache()
    bump_shared_flag_epoch()


def seed_benchmark_world(num_users: int = 200, num_questions: int = 300) -> dict:
    from django.contrib.sessions.backends.db import SessionStore
    from django.core.files.base import ContentFile
    from django.core.files.storage import default_storage
    from django.utils import timezone

    from apps.accounts.models import User
    from apps.content.models import (
        LearningObject,
        LearningObjectAsset,
        LearningObjectVersion,
    )
    from apps.education.models import AcademicProgram, EducationNode, StudentCohort
    from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
    from apps.files.models import ManagedFile
    from apps.knowledge.graph_services import (
        create_canonical_concept,
        create_content_anchor,
        publish_canonical_concept,
        review_content_anchor,
    )
    from apps.knowledge.models import ContentAnchor
    from apps.questions.models import Question, QuestionOption, QuestionVersion

    # Start with flags OFF while seeding
    set_intelligence_flags(False)

    tag = uuid4().hex[:6]
    now = timezone.now()
    admin = User.objects.create_user(
        email=f"bench_adm_{tag}@example.test",
        password="BenchPassword123!",
        full_name="Bench Admin",
        is_staff=True,
        is_superuser=True,
        email_verified_at=now,
    )
    prog = AcademicProgram.objects.create(
        code=f"bp_{tag}",
        name_en="Bench Dentistry",
        name_ar="طب الأسنان",
        is_active=True,
    )
    cohort = StudentCohort.objects.create(
        program=prog,
        code=f"bc_{tag}",
        name_en="Bench Cohort",
        name_ar="دفعة اختبار",
        is_active=True,
    )
    node = EducationNode.objects.create(
        title=f"Bench Oral Pathology {tag}",
        slug=f"bench-op-{tag}",
        path=f"/bench-op-{tag}/",
        kind=EducationNode.Kind.SUBJECT,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    cohort.content_nodes.add(node)

    lo = LearningObject.objects.create(
        owner=admin, workflow_status=LearningObject.WorkflowStatus.PUBLISHED
    )
    ver = LearningObjectVersion.objects.create(
        learning_object=lo,
        version_number=1,
        academic_node=node,
        content_type=LearningObjectVersion.ContentType.PDF,
        title=f"Bench Sheet {tag}",
        created_by=admin,
    )
    lo.current_version = ver
    lo.published_version = ver
    lo.save(update_fields=["current_version", "published_version"])

    # Real 512 KB PDF stored via default_storage for real HTTP 206 Range streaming
    pdf_header = b"%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n"
    pdf_body = (b"% Lock-in benchmark synthetic PDF stream payload line\n") * 10240
    pdf_bytes = pdf_header + pdf_body + b"\n%%EOF\n"
    blob_rel = f"bench/bench_{tag}.pdf"
    saved_blob = default_storage.save(blob_rel, ContentFile(pdf_bytes))
    mf = ManagedFile.objects.create(
        owner=admin,
        kind=ManagedFile.Kind.PDF,
        blob=saved_blob,
        original_name=f"bench_{tag}.pdf",
        content_type="application/pdf",
        size_bytes=len(pdf_bytes),
        checksum_sha256=hashlib.sha256(pdf_bytes).hexdigest(),
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    LearningObjectAsset.objects.create(
        version=ver,
        managed_file=mf,
        role=LearningObjectAsset.Role.PRIMARY,
    )

    # 10 published concepts + approved sheet page anchors
    concepts = []
    for ci in range(10):
        c = create_canonical_concept(
            actor=admin,
            canonical_key=f"bench.concept.{tag}.{ci}",
            title_en=f"Bench Concept {ci}",
            title_ar=f"مفهوم {ci}",
            domain="dentistry",
        )
        publish_canonical_concept(actor=admin, concept_id=c.pk)
        a_page = create_content_anchor(
            concept_id=c.pk,
            target_type=ContentAnchor.TargetType.SHEET_PAGE,
            target_id=f"{lo.pk}:p{ci + 1}",
            content_version_id=ver.pk,
            academic_node_id=node.pk,
        )
        review_content_anchor(
            actor=admin, anchor_id=a_page.pk, review_status="approved"
        )
        concepts.append(c)

    # 300 published MCQ questions anchored to the 10 concepts
    questions_meta = []
    for qi in range(num_questions):
        q = Question.objects.create(
            owner=admin, workflow_status=Question.WorkflowStatus.PUBLISHED
        )
        qv = QuestionVersion.objects.create(
            question=q,
            version_number=1,
            academic_node=node,
            source_learning_object=lo,
            source_page=(qi % 10) + 1,
            question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
            difficulty=QuestionVersion.Difficulty.MEDIUM,
            prompt=f"Bench MCQ {qi} on concept {qi % 10}?",
            explanation="Verified deterministic bench explanation.",
            created_by=admin,
        )
        ok = QuestionOption.objects.create(
            version=qv, text="Correct", is_correct=True, position=1
        )
        bad = QuestionOption.objects.create(
            version=qv, text="Wrong", is_correct=False, position=2
        )
        q.current_version = qv
        q.published_version = qv
        q.save(update_fields=["current_version", "published_version"])
        qa = create_content_anchor(
            concept_id=concepts[qi % 10].pk,
            target_type=ContentAnchor.TargetType.QUESTION_VERSION,
            target_id=str(qv.pk),
            content_version_id=qv.pk,
            academic_node_id=node.pk,
        )
        review_content_anchor(actor=admin, anchor_id=qa.pk, review_status="approved")
        questions_meta.append(
            {
                "question_id": str(q.pk),
                "ok_choice_id": str(ok.pk),
                "bad_choice_id": str(bad.pk),
            }
        )

    # Entitlement definitions
    def_prem, _ = EntitlementDefinition.objects.get_or_create(
        code="content.premium", defaults={"title": "content.premium"}
    )
    def_q, _ = EntitlementDefinition.objects.get_or_create(
        code="questions.access", defaults={"title": "questions.access"}
    )

    # 200 full-subscriber users + real Django DB sessions
    users_meta = []
    csrf_secret = "b" * 32
    for ui in range(num_users):
        u = User.objects.create_user(
            email=f"bench_u{ui}_{tag}@example.test",
            password=None,
            full_name=f"Bench Student {ui}",
            email_verified_at=now,
            cohort=cohort,
        )
        EntitlementGrant.objects.bulk_create(
            [
                EntitlementGrant(
                    user=u,
                    entitlement=def_prem,
                    status=EntitlementGrant.Status.ACTIVE,
                    source_type=EntitlementGrant.SourceType.MANUAL,
                    source_id=uuid4(),
                    starts_at=now - timedelta(days=30),
                    ends_at=now + timedelta(days=30),
                ),
                EntitlementGrant(
                    user=u,
                    entitlement=def_q,
                    status=EntitlementGrant.Status.ACTIVE,
                    source_type=EntitlementGrant.SourceType.MANUAL,
                    source_id=uuid4(),
                    starts_at=now - timedelta(days=30),
                    ends_at=now + timedelta(days=30),
                ),
            ]
        )
        sess = SessionStore()
        sess["_auth_user_id"] = str(u.pk)
        sess["_auth_user_backend"] = "django.contrib.auth.backends.ModelBackend"
        sess["_auth_user_hash"] = u.get_session_auth_hash()
        sess.save()
        users_meta.append(
            {
                "user_id": str(u.pk),
                "sessionid": sess.session_key,
                "csrftoken": csrf_secret,
            }
        )

    return {
        "sheet_id": str(lo.pk),
        "file_id": str(mf.pk),
        "pdf_size_bytes": len(pdf_bytes),
        "users": users_meta,
        "questions": questions_meta,
    }


def make_headers(user_meta: dict, extra: dict | None = None) -> dict[str, str]:
    h = {
        "Cookie": f"sessionid={user_meta['sessionid']}; csrftoken={user_meta['csrftoken']}",
        "X-CSRFToken": user_meta["csrftoken"],
        "Referer": BASE_URL + "/",
        "Host": f"127.0.0.1:{GUNICORN_PORT}",
    }
    if extra:
        h.update(extra)
    return h


def wait_for_gunicorn(http: urllib3.PoolManager, timeout_s: float = 30.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            r = http.request("GET", f"{BASE_URL}/api/v1/health", timeout=2.0)
            if r.status in (200, 404, 403):
                return
        except Exception:
            pass
        time.sleep(0.3)
    raise RuntimeError("Gunicorn failed to start within timeout")


def run_ab_answer_regression(http: urllib3.PoolManager, world: dict) -> dict:
    """Interleaved A/B HTTP answer-write benchmark (6 blocks x 40 reqs = 120 OFF + 120 ON)."""
    sheet_id = world["sheet_id"]
    users = world["users"]
    questions = world["questions"]

    # Warmup 20 requests across workers with flags OFF
    set_intelligence_flags(False)
    time.sleep(1.3)
    for i in range(20):
        u = users[i % 10]
        q = questions[i]
        body = json.dumps({"choice_ids": [q["bad_choice_id"]]}).encode()
        r = http.request(
            "POST",
            f"{BASE_URL}/api/v1/catalog/sheets/{sheet_id}/questions/{q['question_id']}/answer",
            body=body,
            headers=make_headers(u, {"Content-Type": "application/json"}),
            timeout=10.0,
        )
        assert r.status in (200, 201), f"Warmup failed: {r.status} {r.data[:200]}"

    off_latencies: list[float] = []
    on_latencies: list[float] = []
    blocks: list[dict] = []
    q_cursor = 20

    # 6 alternating blocks: OFF, ON, OFF, ON, OFF, ON (40 fresh answers each)
    for block_idx, enabled in enumerate((False, True, False, True, False, True)):
        set_intelligence_flags(enabled)
        # Wait >1.0s TTL so all Gunicorn workers pick up shared epoch immediately
        time.sleep(1.3)
        block_lats: list[float] = []
        errors = 0
        for j in range(40):
            u = users[10 + (block_idx * 40 + j) % 80]
            q = questions[q_cursor % len(questions)]
            q_cursor += 1
            body = json.dumps(
                {
                    "choice_ids": [
                        q["bad_choice_id"] if j % 2 == 0 else q["ok_choice_id"]
                    ]
                }
            ).encode()
            t0 = time.perf_counter()
            r = http.request(
                "POST",
                f"{BASE_URL}/api/v1/catalog/sheets/{sheet_id}/questions/{q['question_id']}/answer",
                body=body,
                headers=make_headers(u, {"Content-Type": "application/json"}),
                timeout=10.0,
            )
            dt_ms = (time.perf_counter() - t0) * 1000.0
            if r.status in (200, 201):
                block_lats.append(dt_ms)
            else:
                errors += 1
        if enabled:
            on_latencies.extend(block_lats)
        else:
            off_latencies.extend(block_lats)
        blocks.append(
            {
                "block": block_idx + 1,
                "intelligence_enabled": enabled,
                "errors": errors,
                **summarize_latencies(block_lats),
            }
        )

    off_sum = summarize_latencies(off_latencies)
    on_sum = summarize_latencies(on_latencies)
    p95_delta_pct = (
        round(((on_sum["p95_ms"] - off_sum["p95_ms"]) / off_sum["p95_ms"]) * 100.0, 2)
        if off_sum["p95_ms"] > 0
        else 0.0
    )
    p50_delta_pct = (
        round(((on_sum["p50_ms"] - off_sum["p50_ms"]) / off_sum["p50_ms"]) * 100.0, 2)
        if off_sum["p50_ms"] > 0
        else 0.0
    )
    return {
        "blocks": blocks,
        "off_summary": off_sum,
        "on_summary": on_sum,
        "p50_delta_pct": p50_delta_pct,
        "p95_delta_pct": p95_delta_pct,
        "passes_10pct_p95_gate": p95_delta_pct <= 10.0,
    }


def prepare_retry_targets(http: urllib3.PoolManager, world: dict) -> None:
    """Reserve one already-answered question per synthetic student outside timed tiers."""
    q = world["questions"][-1]
    for user in world["users"]:
        response = http.request(
            "POST",
            f"{BASE_URL}/api/v1/catalog/sheets/{world['sheet_id']}/questions/{q['question_id']}/answer",
            body=json.dumps({"choice_ids": [q["bad_choice_id"]]}).encode(),
            headers=make_headers(user, {"Content-Type": "application/json"}),
            timeout=30,
        )
        if response.status not in (200, 201):
            raise RuntimeError(f"Retry fixture setup failed with HTTP {response.status}")
    world["retry_target"] = world["questions"].pop()


def run_concurrency_tier(
    http: urllib3.PoolManager,
    world: dict,
    concurrency: int,
    requests_per_client: int,
    gunicorn_pid: int,
    scheduler_pid: int,
    seed_offset: int,
) -> dict:
    sheet_id = world["sheet_id"]
    file_id = world["file_id"]
    users = world["users"]
    questions = world["questions"]

    def worker(client_idx: int) -> list[tuple[str, int, float]]:
        rng = random.Random(seed_offset + client_idx)
        u = users[client_idx % len(users)]
        out: list[tuple[str, int, float]] = []
        for step in range(requests_per_client):
            roll = (client_idx + step) % 6
            q = questions[(client_idx * 3 + step) % len(questions)]
            t0 = time.perf_counter()
            try:
                if roll == 0:
                    ep = "mcq_answer"
                    choice = (
                        q["bad_choice_id"] if rng.random() < 0.7 else q["ok_choice_id"]
                    )
                    r = http.request(
                        "POST",
                        f"{BASE_URL}/api/v1/catalog/sheets/{sheet_id}/questions/{q['question_id']}/answer",
                        body=json.dumps({"choice_ids": [choice]}).encode(),
                        headers=make_headers(
                            u,
                            {"Content-Type": "application/json", "Connection": "close"},
                        ),
                        timeout=30.0,
                    )
                elif roll == 1:
                    ep = "mcq_retry"
                    q = world["retry_target"]
                    r = http.request(
                        "POST",
                        f"{BASE_URL}/api/v1/catalog/sheets/{sheet_id}/questions/{q['question_id']}/retry",
                        body=json.dumps(
                            {"choice_ids": [q["bad_choice_id"]], "retry_key": str(uuid4())}
                        ).encode(),
                        headers=make_headers(
                            u,
                            {"Content-Type": "application/json", "Connection": "close"},
                        ),
                        timeout=30.0,
                    )
                elif roll == 2:
                    ep = "pdf_stream_206"
                    r = http.request(
                        "GET",
                        f"{BASE_URL}/api/v1/files/{file_id}/view",
                        headers=make_headers(
                            u, {"Range": "bytes=0-65535", "Connection": "close"}
                        ),
                        timeout=30.0,
                    )
                elif roll == 3:
                    ep = "intelligence_memory"
                    r = http.request(
                        "GET",
                        f"{BASE_URL}/api/v1/intelligence/memory",
                        headers=make_headers(u, {"Connection": "close"}),
                        timeout=30.0,
                    )
                elif roll == 4:
                    ep = "intelligence_recommendations"
                    r = http.request(
                        "GET",
                        f"{BASE_URL}/api/v1/intelligence/recommendations?limit=6",
                        headers=make_headers(u, {"Connection": "close"}),
                        timeout=30.0,
                    )
                else:
                    ep = "starmo_context"
                    r = http.request(
                        "GET",
                        f"{BASE_URL}/api/v1/intelligence/starmo/context?active_activity=idle",
                        headers=make_headers(u, {"Connection": "close"}),
                        timeout=30.0,
                    )
                status_code = r.status
            except Exception:
                status_code = 0
            dt_ms = (time.perf_counter() - t0) * 1000.0
            out.append((ep, status_code, dt_ms))
        return out

    t_start = time.perf_counter()
    all_rows: list[tuple[str, int, float]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as pool:
        futs = [pool.submit(worker, i) for i in range(concurrency)]
        for f in concurrent.futures.as_completed(futs):
            all_rows.extend(f.result())
    elapsed_s = time.perf_counter() - t_start

    by_ep: dict[str, list[float]] = {}
    ep_ok: dict[str, int] = {}
    ep_err: dict[str, int] = {}
    status_counts: dict[str, int] = {}
    all_lats: list[float] = []
    for ep, code, dt_ms in all_rows:
        status_counts[str(code)] = status_counts.get(str(code), 0) + 1
        # Only successful endpoint responses contribute to latency percentiles.
        if code in (200, 201, 206):
            ep_ok[ep] = ep_ok.get(ep, 0) + 1
            by_ep.setdefault(ep, []).append(dt_ms)
            all_lats.append(dt_ms)
        else:
            ep_err[ep] = ep_err.get(ep, 0) + 1

    return {
        "concurrency": concurrency,
        "requests_per_client": requests_per_client,
        "total_requests": len(all_rows),
        "elapsed_seconds": round(elapsed_s, 2),
        "throughput_rps": round(len(all_rows) / max(elapsed_s, 0.001), 2),
        "status_counts": status_counts,
        "overall_success_latency": summarize_latencies(all_lats),
        "endpoints": {
            ep: {
                "ok": ep_ok.get(ep, 0),
                "non_2xx": ep_err.get(ep, 0),
                **summarize_latencies(by_ep.get(ep, [])),
            }
            for ep in sorted(set(list(ep_ok.keys()) + list(ep_err.keys())))
        },
        "resources": {
            "gunicorn_rss_mb": get_proc_rss_mb(gunicorn_pid),
            "scheduler_rss_mb": get_proc_rss_mb(scheduler_pid),
            "pg18_docker": get_pg_docker_stats(),
        },
    }


def collect_pipeline_snapshot() -> dict:
    from django.db import connection

    from apps.intelligence.models import (
        DiagnosticHypothesis,
        DirtyConceptQueue,
        Intervention,
        LearnerConceptState,
        LearningDecision,
        LearningEvent,
        LearningEvidence,
        LearningOutboxEvent,
    )

    connection.close()
    pending_outbox = LearningOutboxEvent.objects.filter(
        status__in=[
            LearningOutboxEvent.Status.PENDING,
            LearningOutboxEvent.Status.PROCESSING,
        ]
    ).count()
    dead_letters = LearningOutboxEvent.objects.filter(
        status=LearningOutboxEvent.Status.DEAD_LETTER
    ).count()
    processed_outbox = LearningOutboxEvent.objects.filter(
        status=LearningOutboxEvent.Status.DONE
    ).count()
    return {
        "learning_events": LearningEvent.objects.count(),
        "outbox_processed": processed_outbox,
        "outbox_pending": pending_outbox,
        "outbox_dead_letters": dead_letters,
        "learning_evidence": LearningEvidence.objects.count(),
        "concept_states": LearnerConceptState.objects.count(),
        "dirty_queue_remaining": DirtyConceptQueue.objects.count(),
        "diagnostic_hypotheses": DiagnosticHypothesis.objects.count(),
        "learning_decisions": LearningDecision.objects.count(),
        "interventions": Intervention.objects.count(),
    }


def main() -> None:
    setup_django()
    RESULTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    # Clean any stale suppression ledger artifacts before benchmark
    ledger_dir = BACKEND_DIR / "media" / "_privacy_suppression_ledger"
    if ledger_dir.exists():
        shutil.rmtree(ledger_dir, ignore_errors=True)

    print(
        "[1/5] Seeding benchmark world (200 users, 300 MCQs, 10 concepts, 512KB PDF)..."
    )
    t0 = time.perf_counter()
    world = seed_benchmark_world(num_users=200, num_questions=300)
    print(f"      Seeded in {time.perf_counter() - t0:.1f}s")

    env = os.environ.copy()
    env["DATABASE_URL"] = DEFAULT_DB_URL
    env["DJANGO_SETTINGS_MODULE"] = "config.settings.local"
    env["PYTHONPATH"] = str(BACKEND_DIR)

    gunicorn_bin = str(BACKEND_DIR / ".venv" / "bin" / "gunicorn")
    python_bin = str(BACKEND_DIR / ".venv" / "bin" / "python")

    gunicorn_proc = subprocess.Popen(
        [
            gunicorn_bin,
            "config.wsgi:application",
            "--bind",
            f"127.0.0.1:{GUNICORN_PORT}",
            "--workers",
            "3",
            "--threads",
            "4",
            "--timeout",
            "60",
            "--access-logfile",
            "-",
            "--error-logfile",
            "-",
        ],
        cwd=str(BACKEND_DIR),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    scheduler_proc = None
    http = urllib3.PoolManager(maxsize=240, retries=False)

    try:
        wait_for_gunicorn(http)
        print(f"[2/5] Gunicorn ready on {BASE_URL} (PID {gunicorn_proc.pid})")

        print(
            "[3/5] Running Stage A: Interleaved A/B real HTTP answer-write regression gate..."
        )
        ab_result = run_ab_answer_regression(http, world)
        print(
            f"      Stage A complete: OFF p95={ab_result['off_summary']['p95_ms']}ms | "
            f"ON p95={ab_result['on_summary']['p95_ms']}ms | "
            f"delta={ab_result['p95_delta_pct']}% | gate={ab_result['passes_10pct_p95_gate']}"
        )

        prepare_retry_targets(http, world)

        # Turn ALL P1 + P2 flags ON and launch real background scheduler process!
        set_intelligence_flags(True)
        time.sleep(1.3)
        scheduler_proc = subprocess.Popen(
            [
                python_bin,
                str(BACKEND_DIR / "manage.py"),
                "run_operations_scheduler",
                "--only",
                "intelligence_outbox_fast,intelligence_suppression_sync,intelligence_decisions",
            ],
            cwd=str(BACKEND_DIR),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(2.0)
        print(
            f"[4/5] Background scheduler running (PID {scheduler_proc.pid}); starting 20/100/200 ramp..."
        )

        tiers = []
        for idx, (conc, reqs) in enumerate(((20, 6), (100, 4), (200, 3))):
            print(
                f"      Running tier: {conc} concurrent clients x {reqs} reqs ({conc * reqs} total)..."
            )
            tier_res = run_concurrency_tier(
                http=http,
                world=world,
                concurrency=conc,
                requests_per_client=reqs,
                gunicorn_pid=gunicorn_proc.pid,
                scheduler_pid=scheduler_proc.pid,
                seed_offset=1000 * (idx + 1),
            )
            tiers.append(tier_res)
            print(
                f"      -> {conc} clients: {tier_res['throughput_rps']} req/s, "
                f"p50={tier_res['overall_success_latency']['p50_ms']}ms, "
                f"p95={tier_res['overall_success_latency']['p95_ms']}ms, "
                f"Gunicorn={tier_res['resources']['gunicorn_rss_mb']}MB, "
                f"Scheduler={tier_res['resources']['scheduler_rss_mb']}MB"
            )

        # Wait up to 25s for live background scheduler to drain outbox + dirty concepts
        print(
            "[5/5] Waiting for live background scheduler to drain outbox & decision queue..."
        )
        drain_start = time.perf_counter()
        snapshot = collect_pipeline_snapshot()
        while (
            snapshot["outbox_pending"] > 0 or snapshot["dirty_queue_remaining"] > 0
        ) and (time.perf_counter() - drain_start) < 25.0:
            time.sleep(1.0)
            snapshot = collect_pipeline_snapshot()
        drain_seconds = round(time.perf_counter() - drain_start, 2)

        payload = {
            "benchmark_type": "production_equivalent_http_integrated",
            "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "topology": {
                "http_server": "gunicorn 3 workers x 4 threads (12 concurrent WSGI threads)",
                "database": "PostgreSQL 18 (Docker 1 GiB RAM / 2 vCPU)",
                "scheduler": "run_operations_scheduler --only intelligence_outbox_fast,intelligence_suppression_sync,intelligence_decisions",
                "pdf_size_bytes": world["pdf_size_bytes"],
                "seeded_users": len(world["users"]),
                "seeded_questions": len(world["questions"]),
            },
            "stage_a_interleaved_ab_http_answer_write": ab_result,
            "stage_b_concurrency_tiers": tiers,
            "pipeline_drain": {
                "drain_wait_seconds": drain_seconds,
                **snapshot,
            },
        }
        RESULTS_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        print(f"BENCHMARK_COMPLETE saved -> {RESULTS_PATH}")
        print(json.dumps(payload["pipeline_drain"], indent=2))
    finally:
        if scheduler_proc is not None:
            scheduler_proc.terminate()
            try:
                scheduler_proc.wait(timeout=5)
            except Exception:
                scheduler_proc.kill()
        gunicorn_proc.terminate()
        try:
            gunicorn_proc.wait(timeout=5)
        except Exception:
            gunicorn_proc.kill()


if __name__ == "__main__":
    main()
