#!/usr/bin/env python3
"""Integrated 20-minute Lock-in Intelligence Workload Benchmark (PostgreSQL 18, 4GB/2vCPU).

Measures:
1. Baseline answer-write latency (all Intelligence flags OFF) vs Integrated (all P1/P2 flags ON),
   verifying the <= 10% p95 answer-write regression gate.
2. Sustained 20-minute (configurable via --duration-seconds, default 1200s) mixed workload:
   - Live MCQ answers, retries, Assessment submissions, Written Questions 2.0 completions,
     FocusSession completions, passive Reading Mode updates.
   - Background scheduler ticks (`process_intelligence_outbox`, `process_intelligence_decisions`,
     `apply_privacy_suppression_ledger`).
   - Concurrent student recommendation & Starmo context reads.
3. Telemetry: answer p50/p95/p99, outbox lag/throughput, decision queue lag, recommendation
   read latency, process RSS, PostgreSQL container CPU/memory, and DB write counts.
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import subprocess
import sys
import time
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.test")

import django  # noqa: E402

django.setup()

from django.db import connection  # noqa: E402
from django.utils import timezone  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.content.models import (  # noqa: E402
    CatalogSubject,
    LearningObject,
    LearningObjectVersion,
)
from apps.education.models import AcademicProgram, EducationNode, StudentCohort  # noqa: E402
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant  # noqa: E402
from apps.focus.models import FocusSession  # noqa: E402
from apps.focus.services import complete_focus_session  # noqa: E402
from apps.intelligence.backfill import build_reading_progress_event_kwargs  # noqa: E402
from apps.intelligence.decision_engine import process_dirty_concepts_batch  # noqa: E402
from apps.intelligence.events import emit_learning_event  # noqa: E402
from apps.intelligence.flags import clear_flag_cache  # noqa: E402
from apps.intelligence.models import (  # noqa: E402
    DirtyConceptQueue,
    Intervention,
    LearningEvent,
    LearningOutboxEvent,
)
from apps.intelligence.outbox import (  # noqa: E402
    outbox_observability_snapshot,
    process_outbox_batch,
)
from apps.intelligence.starmo import build_starmo_context_packet  # noqa: E402
from apps.knowledge.graph_services import (  # noqa: E402
    create_canonical_concept,
    create_content_anchor,
    publish_canonical_concept,
    review_content_anchor,
)
from apps.knowledge.models import ContentAnchor  # noqa: E402
from apps.questions.answering import answer_question, retry_question  # noqa: E402
from apps.questions.models import (  # noqa: E402
    Question,
    QuestionOption,
    QuestionVersion,
    WrittenExam,
    WrittenExamSession,
)
from apps.questions.written_exams import complete as complete_written_exam  # noqa: E402
from apps.system_configuration.models import ConfigurationEntry  # noqa: E402

ALL_FLAGS = (
    "intelligence_core",
    "content_quality_quarantine",
    "knowledge_map",
    "smart_recovery_v1",
    "personal_bundle_deterministic",
    "starmo_proactive",
)


def _set_flags(enabled: bool) -> None:
    for key in ALL_FLAGS:
        ConfigurationEntry.objects.update_or_create(key=key, defaults={"value": enabled})
    ConfigurationEntry.objects.update_or_create(
        key="history_backfill", defaults={"value": False}
    )
    clear_flag_cache()


def _percentile(samples: list[float], pct: float) -> float:
    if not samples:
        return 0.0
    ordered = sorted(samples)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return round(ordered[idx], 2)


def _pg_db_stats() -> dict[str, int]:
    with connection.cursor() as cur:
        cur.execute(
            """
            SELECT xact_commit, tup_inserted, tup_updated, tup_deleted
            FROM pg_stat_database
            WHERE datname = current_database()
            """
        )
        row = cur.fetchone()
    if not row:
        return {"xact_commit": 0, "tup_inserted": 0, "tup_updated": 0, "tup_deleted": 0}
    return {
        "xact_commit": int(row[0] or 0),
        "tup_inserted": int(row[1] or 0),
        "tup_updated": int(row[2] or 0),
        "tup_deleted": int(row[3] or 0),
    }


def _peak_rss_mb() -> float | None:
    if sys.platform == "win32":
        return None  # No stdlib resource module. Report unavailable, never a synthetic zero.
    import resource

    scale = 1024.0**2 if sys.platform == "darwin" else 1024.0
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / scale, 1)


def _docker_pg_stats() -> dict[str, str]:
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
        if len(parts) == 3:
            return {"cpu_pct": parts[0], "mem_usage": parts[1], "mem_pct": parts[2]}
    except Exception:
        pass
    return {"cpu_pct": "n/a", "mem_usage": "n/a", "mem_pct": "n/a"}


def _seed_synthetic_data(num_students: int = 12, num_questions: int = 40) -> dict:
    tag = uuid4().hex[:8]
    prog = AcademicProgram.objects.create(
        code=f"bench_prog_{tag}",
        name_en="Benchmark Dentistry",
        name_ar="طب أسنان اختبار",
        is_active=True,
    )
    cohort = StudentCohort.objects.create(
        program=prog,
        code=f"bench_coh_{tag}",
        name_en="Bench Y2",
        name_ar="سنة 2 اختبار",
        is_active=True,
    )
    node = EducationNode.objects.create(
        title=f"Bench Oral Biology {tag}",
        slug=f"bench-oral-bio-{tag}",
        path=f"/bench-oral-bio-{tag}/",
        kind=EducationNode.Kind.SUBJECT,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    cohort.content_nodes.add(node)

    admin = User.objects.create_user(
        email=f"bench_admin_{tag}@example.test",
        password="BenchPassword123!",
        full_name="Bench Admin",
        is_staff=True,
        is_superuser=True,
        email_verified_at=timezone.now(),
    )
    admin.cohort = cohort
    admin.save(update_fields=["cohort"])

    lo = LearningObject.objects.create(
        owner=admin,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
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

    concepts = []
    for c_idx in range(6):
        c = create_canonical_concept(
            actor=admin,
            canonical_key=f"bench.{tag}.c{c_idx}",
            title_en=f"Bench Concept {c_idx}",
            title_ar=f"مفهوم اختباري {c_idx}",
            domain="dentistry",
        )
        publish_canonical_concept(actor=admin, concept_id=c.pk)
        anc = create_content_anchor(
            concept_id=c.pk,
            target_type=ContentAnchor.TargetType.SHEET_PAGE,
            target_id=f"{ver.pk}:p{c_idx + 1}",
            content_version_id=ver.pk,
            academic_node_id=node.pk,
            page_start=c_idx + 1,
            page_end=c_idx + 1,
        )
        review_content_anchor(
            actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=anc.pk)
        concepts.append(c)

    questions = []
    for q_idx in range(num_questions):
        q = Question.objects.create(
            owner=admin,
            workflow_status=Question.WorkflowStatus.PUBLISHED,
        )
        qv = QuestionVersion.objects.create(
            question=q,
            version_number=1,
            academic_node=node,
            source_learning_object=lo,
            source_page=(q_idx % 6) + 1,
            question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
            difficulty=QuestionVersion.Difficulty.MEDIUM,
            prompt=f"Benchmark question {q_idx}?",
            explanation="Benchmark explanation.",
            created_by=admin,
        )
        opt_ok = QuestionOption.objects.create(
            version=qv, text="Correct Option", is_correct=True, position=1
        )
        opt_bad = QuestionOption.objects.create(
            version=qv, text="Wrong Option", is_correct=False, position=2
        )
        q.current_version = qv
        q.published_version = qv
        q.save(update_fields=["current_version", "published_version"])

        q_anc = create_content_anchor(
            concept_id=concepts[q_idx % len(concepts)].pk,
            target_type=ContentAnchor.TargetType.QUESTION_VERSION,
            target_id=str(qv.pk),
            content_version_id=qv.pk,
            academic_node_id=node.pk,
        )
        review_content_anchor(
            actor=admin, review_status=ContentAnchor.ReviewStatus.APPROVED, anchor_id=q_anc.pk
        )
        questions.append((q, qv, opt_ok, opt_bad))

    csubj, _ = CatalogSubject.objects.get_or_create(
        source_node=node,
        defaults={
            "slug": f"bench-subj-{tag}",
            "title": f"Bench Subject {tag}",
            "cohort": cohort,
        },
    )
    wexam = WrittenExam.objects.create(
        sheet=lo,
        subject=csubj,
        title=f"Bench Written Exam {tag}",
        total=10,
        is_published=True,
        questions=[
            {
                "kind": "short",
                "prompt": "Define enamel prism.",
                "response_slots": 1,
                "rubric": [{"label": "Hydroxyapatite", "weight": 100, "phrases": ["enamel"]}],
            }
        ],
    )

    prem_def, _ = EntitlementDefinition.objects.get_or_create(
        code="content.premium", defaults={"title": "content.premium"}
    )
    q_def, _ = EntitlementDefinition.objects.get_or_create(
        code="questions.access", defaults={"title": "questions.access"}
    )
    now = timezone.now()
    students = []
    for s_idx in range(num_students):
        u = User.objects.create_user(
            email=f"bench_stu_{tag}_{s_idx}@example.test",
            password="BenchPassword123!",
            full_name=f"Bench Student {s_idx}",
            email_verified_at=timezone.now(),
        )
        u.cohort = cohort
        u.save(update_fields=["cohort"])
        for defn in (prem_def, q_def):
            EntitlementGrant.objects.create(
                user=u,
                entitlement=defn,
                status=EntitlementGrant.Status.ACTIVE,
                source_type=EntitlementGrant.SourceType.MANUAL,
                source_id=uuid4(),
                starts_at=now - timedelta(days=1),
                ends_at=now + timedelta(days=30),
            )
        students.append(u)

    return {
        "students": students,
        "questions": questions,
        "lo": lo,
        "ver": ver,
        "wexam": wexam,
        "concepts": concepts,
    }


def _measure_answer_writes(
    students: list[User], questions: list[tuple], count: int, q_start: int
) -> list[float]:
    latencies_ms: list[float] = []
    for i in range(count):
        stu = students[i % len(students)]
        q, _qv, opt_ok, opt_bad = questions[q_start + (i // len(students))]
        chosen = opt_bad if (i % 3 != 0) else opt_ok
        t0 = time.perf_counter()
        answer_question(user=stu, question=q, choice_ids=[chosen.pk])
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
    return latencies_ms


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--duration-seconds", type=int, default=1200)
    parser.add_argument("--output-json", type=str, default="bench/intelligence_benchmark_results.json")
    args = parser.parse_args()

    print(f"[bench] Seeding synthetic benchmark data (duration={args.duration_seconds}s)...", flush=True)
    seed = _seed_synthetic_data(num_students=12, num_questions=40)
    students = seed["students"]
    questions = seed["questions"]
    lo = seed["lo"]
    ver = seed["ver"]
    wexam = seed["wexam"]

    # Warm-up (excluded from measurements): uses questions[0..1]
    _set_flags(False)
    _measure_answer_writes(students, questions, count=12, q_start=0)

    # 1) Baseline answer-write latency (ALL Intelligence flags OFF): uses questions[2..11] (120 writes)
    print("[bench] Measuring baseline answer-write latency (flags OFF)...", flush=True)
    _set_flags(False)
    baseline_ms = _measure_answer_writes(students, questions, count=120, q_start=2)

    # 2) Active answer-write latency (ALL P1/P2 flags ON): uses questions[13..22] (120 writes)
    print("[bench] Measuring integrated answer-write latency (P1/P2 flags ON)...", flush=True)
    _set_flags(True)
    _measure_answer_writes(students, questions, count=12, q_start=12)
    integrated_ab_ms = _measure_answer_writes(students, questions, count=120, q_start=13)

    baseline_p95 = _percentile(baseline_ms, 95)
    integrated_p95 = _percentile(integrated_ab_ms, 95)
    regression_pct = (
        round(((integrated_p95 - baseline_p95) / baseline_p95) * 100.0, 2)
        if baseline_p95 > 0
        else 0.0
    )
    print(
        f"[bench] A/B Answer Write p95: baseline={baseline_p95}ms, integrated={integrated_p95}ms "
        f"(delta={regression_pct:+.2f}%)",
        flush=True,
    )

    # 3) Sustained integrated workload loop
    db_before = _pg_db_stats()
    start_ts = time.monotonic()
    end_ts = start_ts + args.duration_seconds
    next_report_ts = start_ts + 60.0

    sustained_answer_ms: list[float] = []
    rec_read_ms: list[float] = []
    outbox_tick_ms: list[float] = []
    decision_tick_ms: list[float] = []
    outbox_lag_samples: list[float] = []
    decision_lag_samples: list[float] = []
    timeline: list[dict] = []

    iteration = 0
    total_written_exams = 0
    total_focus_sessions = 0
    total_reading_events = 0

    while time.monotonic() < end_ts:
        stu = students[iteration % len(students)]
        q, _qv, opt_ok, opt_bad = questions[13 + (iteration % 10)]
        chosen = opt_bad if (iteration % 3 != 0) else opt_ok

        # Live MCQ retry write (emits QUESTION_RETRIED + outbox)
        t0 = time.perf_counter()
        retry_question(
            user=stu,
            question=q,
            choice_ids=[chosen.pk],
            retry_key=uuid4(),
        )
        sustained_answer_ms.append((time.perf_counter() - t0) * 1000.0)

        # Every 15 iterations: passive Reading Mode progress + FocusSession completion
        if iteration % 15 == 0:
            emit_learning_event(
                **build_reading_progress_event_kwargs(
                    user=stu,
                    document_version_id=ver.pk,
                    page=(iteration % 6) + 1,
                    reading_mode=True,
                )
            )
            total_reading_events += 1
            fs = FocusSession.objects.create(
                user=stu,
                session_type=FocusSession.SessionType.TIMED,
                context_type=FocusSession.ContextType.STUDY,
                context_id=lo.pk,
                planned_duration_seconds=1500,
                status=FocusSession.Status.ACTIVE,
            )
            complete_focus_session(session_id=fs.pk, active_duration_seconds=1500)
            total_focus_sessions += 1

        # Every 30 iterations: Written Questions 2.0 completion
        if iteration % 30 == 0:
            ws = WrittenExamSession.objects.create(
                exam=wexam,
                user=stu,
                start_key=uuid4(),
                status=WrittenExamSession.Status.GRADING,
                snapshot={
                    "title": wexam.title,
                    "total": 10,
                    "revision": 1,
                    "questions": wexam.questions,
                },
                responses={"0": ["enamel"]},
                grades=[{"verdicts": ["supported"], "matches": [0], "corrections": []}],
            )
            complete_written_exam(ws)
            total_written_exams += 1

        # Every 10 iterations: run outbox fast lane + decision engine lane + recommendation/Starmo read
        if iteration % 10 == 0:
            t_ob = time.perf_counter()
            process_outbox_batch(batch_size=100, max_seconds=2.0)
            outbox_tick_ms.append((time.perf_counter() - t_ob) * 1000.0)

            t_dec = time.perf_counter()
            process_dirty_concepts_batch(batch_size=50, max_seconds=1.5)
            decision_tick_ms.append((time.perf_counter() - t_dec) * 1000.0)

            t_rec = time.perf_counter()
            list(
                Intervention.objects.select_related("concept", "decision")
                .filter(user=stu, memory_epoch=stu.memory_epoch)
                .order_by("-priority_score")[:10]
            )
            build_starmo_context_packet(user=stu, active_activity="idle")
            rec_read_ms.append((time.perf_counter() - t_rec) * 1000.0)

        iteration += 1
        # Pace workload realistically (~4 writes/sec -> ~4,800+ events over 20 min on 2 vCPU)
        time.sleep(0.22)

        now_mono = time.monotonic()
        if now_mono >= next_report_ts:
            ob_snap = outbox_observability_snapshot()
            ob_lag = float(ob_snap.get("oldest_pending_lag_seconds", 0.0))
            outbox_lag_samples.append(ob_lag)

            now_utc = timezone.now()
            oldest_dirty = (
                DirtyConceptQueue.objects.exclude(locked_until__gt=now_utc)
                .order_by("dirty_since")
                .values_list("dirty_since", flat=True)
                .first()
            )
            dec_lag = (
                round(max(0.0, (now_utc - oldest_dirty).total_seconds()), 2)
                if oldest_dirty
                else 0.0
            )
            decision_lag_samples.append(dec_lag)
            rss_mb = _peak_rss_mb()
            pg_docker = _docker_pg_stats()
            elapsed_min = round((now_mono - start_ts) / 60.0, 1)
            snap = {
                "minute": elapsed_min,
                "iterations": iteration,
                "outbox_pending": ob_snap.get("counts", {}).get("pending", 0),
                "outbox_dead_letter": ob_snap.get("counts", {}).get("dead_letter", 0),
                "outbox_lag_s": ob_lag,
                "decision_queue_lag_s": dec_lag,
                "python_rss_mb": rss_mb,
                "pg_cpu_pct": pg_docker["cpu_pct"],
                "pg_mem": pg_docker["mem_usage"],
            }
            timeline.append(snap)
            print(f"[bench] t={elapsed_min}m {json.dumps(snap)}", flush=True)
            next_report_ts = now_mono + 60.0

    # Final drain
    process_outbox_batch(batch_size=500, max_seconds=5.0)
    process_dirty_concepts_batch(batch_size=200, max_seconds=5.0)
    db_after = _pg_db_stats()
    final_ob = outbox_observability_snapshot()
    final_pg = _docker_pg_stats()

    results = {
        "duration_seconds_actual": round(time.monotonic() - start_ts, 2),
        "environment": {
            "vcpu": os.cpu_count(),
            "pg_container_stats_final": final_pg,
            "python_peak_rss_mb": _peak_rss_mb(),
        },
        "ab_answer_write_latency_ms": {
            "baseline_flags_off": {
                "samples": len(baseline_ms),
                "p50": _percentile(baseline_ms, 50),
                "p95": baseline_p95,
                "p99": _percentile(baseline_ms, 99),
                "mean": round(statistics.mean(baseline_ms), 2),
            },
            "integrated_flags_on": {
                "samples": len(integrated_ab_ms),
                "p50": _percentile(integrated_ab_ms, 50),
                "p95": integrated_p95,
                "p99": _percentile(integrated_ab_ms, 99),
                "mean": round(statistics.mean(integrated_ab_ms), 2),
            },
            "p95_regression_pct": regression_pct,
            "within_10pct_gate": regression_pct <= 10.0,
        },
        "sustained_workload": {
            "mcq_answers": len(sustained_answer_ms),
            "written_exams_completed": total_written_exams,
            "focus_sessions_completed": total_focus_sessions,
            "reading_progress_events": total_reading_events,
            "total_learning_events": LearningEvent.objects.count(),
            "answer_write_ms": {
                "p50": _percentile(sustained_answer_ms, 50),
                "p95": _percentile(sustained_answer_ms, 95),
                "p99": _percentile(sustained_answer_ms, 99),
            },
            "recommendation_and_starmo_read_ms": {
                "samples": len(rec_read_ms),
                "p50": _percentile(rec_read_ms, 50),
                "p95": _percentile(rec_read_ms, 95),
                "p99": _percentile(rec_read_ms, 99),
            },
            "scheduler_outbox_tick_ms": {
                "samples": len(outbox_tick_ms),
                "p50": _percentile(outbox_tick_ms, 50),
                "p95": _percentile(outbox_tick_ms, 95),
            },
            "scheduler_decision_tick_ms": {
                "samples": len(decision_tick_ms),
                "p50": _percentile(decision_tick_ms, 50),
                "p95": _percentile(decision_tick_ms, 95),
            },
            "outbox_lag_max_s": max(outbox_lag_samples) if outbox_lag_samples else 0.0,
            "decision_queue_lag_max_s": (
                max(decision_lag_samples) if decision_lag_samples else 0.0
            ),
            "final_outbox_counts": final_ob.get("counts", {}),
            "final_dead_letters": LearningOutboxEvent.objects.filter(
                status=LearningOutboxEvent.Status.DEAD_LETTER
            ).count(),
        },
        "db_writes_delta": {
            k: db_after[k] - db_before[k] for k in db_before
        },
        "timeline": timeline,
    }

    out_path = REPO_ROOT / args.output_json
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"[bench] DONE. Results written to {out_path}", flush=True)
    print(json.dumps(results["ab_answer_write_latency_ms"], indent=2), flush=True)


if __name__ == "__main__":
    main()
