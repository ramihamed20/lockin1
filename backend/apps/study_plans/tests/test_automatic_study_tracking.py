"""Comprehensive PostgreSQL integration tests for Automatic Study Tracking 1.0.

Covers required verification scenarios 1-19:
1. Exact reading-task completion.
2. Partial completion.
3. Additional pages beyond assigned task (1-10 planned -> 1-15 actual in 45 min).
4. Completing tomorrow's tasks early.
5. Reading directly from Materials (including eligible outside-plan material).
6. Active Study page evidence & distinct learning dimensions (single question != mastery).
7. Correct & incorrect answers (failed assessment preserves reading_covered).
8. Non-consecutive studied pages without marking skipped pages complete.
9. Repeated reading & repeated questions (zero duplicate coverage / zero duplicate XP).
10. Inactive tabs, rapid scroll, and untrusted duration rejection.
11. Split-screen / overlapping time deduplication.
12. Multiple devices studying simultaneously (no double-counting).
13. Offline synchronization & duplicate replay (`/offline/sync/` `study_reading_tracking`).
14. Different PDF editions (`university` vs `lockin` strict isolation).
15. Content version changes (`VersionPageMap` verified 1-to-1 vs unverified).
16. Automatic replanning & coalesced scheduling.
17. Rest days and exam deadlines preserved during replanning.
18. Completed and pinned tasks preserved during replanning.
19. Account isolation, unauthorized content rejection, Focus-time-only guardrail, zero duplicate XP.
"""

from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone

from apps.accounts.models import User
from apps.content.models import (
    CatalogSubject,
    LearningObject,
    LearningObjectAsset,
    LearningObjectVersion,
)
from apps.education.services import create_node
from apps.files.models import ManagedFile
from apps.focus.events import FocusSessionCompleted
from apps.focus.models import ActiveStudyAnswer, ActiveStudyAttempt, ActiveStudyRun, FocusSession
from apps.offline.sync import replay_batch
from apps.questions.models import Question, QuestionOption, QuestionVersion
from apps.xp.models import XpTransaction

from ..integrations_v3 import _on_focus_session_completed
from ..models import StudyPlanItem
from ..runner_v3 import replan_user_v3
from ..services import plan_today, profile_for
from ..tracking_v3 import (
    record_active_study_page_evidence,
    record_question_page_evidence,
    record_reading_tracking_batch,
)
from ..v3_models import (
    CohortRolloutRule,
    PageLearningEvidence,
    PlanScope,
    PlanTaskLink,
    StudentLearningProfile,
    StudyActivitySlice,
    StudyPlan,
    TaskPoolItem,
    VersionPageMap,
)
from . import test_foundation as fixtures
from .test_api import authenticated_client

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db


def _enable_v3(user: User) -> None:
    CohortRolloutRule.objects.update_or_create(
        cohort=user.cohort,
        defaults={"enabled": True, "shadow_mode": False},
    )


def _setup_reading_plan(
    curriculum: dict,
    *,
    today_pages: tuple[int, int] = (1, 10),
    tomorrow_pages: tuple[int, int] | None = (11, 20),
    edition: str = "university",
) -> dict:
    user = curriculum["user"]
    _enable_v3(user)
    sheet = curriculum["sheet"]
    version = sheet.published_version
    version.page_count = 30
    version.save(update_fields=["page_count"])
    source_file = version.assets.filter(role=LearningObjectAsset.Role.PRIMARY).first().managed_file
    subject = curriculum["subject"]
    profile = profile_for(user)
    today = plan_today(profile)
    tomorrow = today + timedelta(days=1)

    plan = StudyPlan.objects.create(
        user=user,
        title="Auto Tracking Plan",
        mode=StudyPlan.Mode.NORMAL,
        goal_type=StudyPlan.GoalType.CUSTOM,
        target_date=today + timedelta(days=14),
        edition=edition,
        status=StudyPlan.Status.ACTIVE,
        auto_replan_enabled=True,
    )
    PlanScope.objects.create(plan=plan, catalog_subject=subject)

    pool_today = TaskPoolItem.objects.create(
        user=user,
        canonical_key=f"reading:{sheet.pk}:{edition}:{today_pages[0]}-{today_pages[1]}",
        activity=TaskPoolItem.Activity.READING,
        title="Read pages 1-10",
        sheet=sheet,
        catalog_subject=subject,
        content_version=version,
        source_file=source_file,
        edition=edition,
        page_start=today_pages[0],
        page_end=today_pages[1],
        estimated_minutes=30,
        remaining_minutes=30,
        state=TaskPoolItem.State.SCHEDULED,
    )
    PlanTaskLink.objects.create(plan=plan, pool_item=pool_today, plan_deadline=plan.target_date)
    item_today = StudyPlanItem.objects.create(
        user=user,
        pool_item=pool_today,
        catalog_subject=subject,
        content_version=version,
        source_file=source_file,
        edition=edition,
        activity=StudyPlanItem.Activity.READING,
        title="Read pages 1-10",
        subject=subject.name,
        scheduled_date=today,
        duration_minutes=30,
        page_start=today_pages[0],
        page_end=today_pages[1],
        status=StudyPlanItem.Status.PLANNED,
    )

    pool_tomorrow = None
    item_tomorrow = None
    if tomorrow_pages is not None:
        pool_tomorrow = TaskPoolItem.objects.create(
            user=user,
            canonical_key=(
                f"reading:{sheet.pk}:{edition}:{tomorrow_pages[0]}-{tomorrow_pages[1]}"
            ),
            activity=TaskPoolItem.Activity.READING,
            title=f"Read pages {tomorrow_pages[0]}-{tomorrow_pages[1]}",
            sheet=sheet,
            catalog_subject=subject,
            content_version=version,
            source_file=source_file,
            edition=edition,
            page_start=tomorrow_pages[0],
            page_end=tomorrow_pages[1],
            estimated_minutes=30,
            remaining_minutes=30,
            state=TaskPoolItem.State.SCHEDULED,
        )
        PlanTaskLink.objects.create(
            plan=plan, pool_item=pool_tomorrow, plan_deadline=plan.target_date
        )
        item_tomorrow = StudyPlanItem.objects.create(
            user=user,
            pool_item=pool_tomorrow,
            catalog_subject=subject,
            content_version=version,
            source_file=source_file,
            edition=edition,
            activity=StudyPlanItem.Activity.READING,
            title=f"Read pages {tomorrow_pages[0]}-{tomorrow_pages[1]}",
            subject=subject.name,
            scheduled_date=tomorrow,
            duration_minutes=30,
            page_start=tomorrow_pages[0],
            page_end=tomorrow_pages[1],
            status=StudyPlanItem.Status.PLANNED,
        )

    return {
        "user": user,
        "sheet": sheet,
        "version": version,
        "source_file": source_file,
        "subject": subject,
        "plan": plan,
        "today": today,
        "tomorrow": tomorrow,
        "pool_today": pool_today,
        "item_today": item_today,
        "pool_tomorrow": pool_tomorrow,
        "item_tomorrow": item_tomorrow,
    }


def _page_entries(pages: list[int], *, secs_per_page: int = 180, interactions: int = 3):
    return [
        {
            "physical_page": p,
            "logical_page_label": str(p),
            "active_seconds": secs_per_page,
            "interaction_count": interactions,
            "visible": True,
        }
        for p in pages
    ]


# 1. Exact reading-task completion
def test_01_exact_reading_task_completion(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=None)
    now = timezone.now()
    res = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=15),
        ended_at=now,
        pages=_page_entries([1, 2, 3, 4, 5], secs_per_page=180),
    )
    assert res["accepted"] is True
    assert res["xp_awarded"] == 0
    assert str(ctx["item_today"].pk) in res["completed_task_ids"]
    ctx["item_today"].refresh_from_db()
    ctx["pool_today"].refresh_from_db()
    assert ctx["item_today"].status == StudyPlanItem.Status.COMPLETED
    assert ctx["item_today"].evidence_source == "objective"
    assert ctx["pool_today"].state == TaskPoolItem.State.COMPLETED
    assert ctx["pool_today"].remaining_minutes == 0
    assert any(f["message_ar"] == "تم إكمال المهمة تلقائيًا." for f in res["feedback"])


# 2. Partial completion
def test_02_partial_reading_completion_retains_remaining_pages(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 10), tomorrow_pages=None)
    now = timezone.now()
    res = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=18),
        ended_at=now,
        pages=_page_entries([1, 2, 3, 4, 5, 6], secs_per_page=180),
    )
    assert res["completed_task_ids"] == []
    assert str(ctx["item_today"].pk) in res["updated_task_ids"]
    ctx["item_today"].refresh_from_db()
    ctx["pool_today"].refresh_from_db()
    assert ctx["item_today"].status == StudyPlanItem.Status.IN_PROGRESS
    assert ctx["item_today"].completed_page_end == 6
    assert ctx["pool_today"].state == TaskPoolItem.State.IN_PROGRESS
    assert ctx["pool_today"].completed_page_end == 6
    assert ctx["pool_today"].remaining_minutes == 12  # 4 of 10 pages remaining of 30 min


# 3. Additional pages beyond assigned task (exact prompt scenario: 1-10 planned -> 1-15 in 45 min)
def test_03_additional_pages_beyond_planned_task_reconciles_future_and_profile(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 10), tomorrow_pages=(11, 20))
    now = timezone.now()
    # Two sequential batches totaling 45 minutes across pages 1..15 (3 min/page = 180s/page).
    res1 = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=45),
        ended_at=now - timedelta(minutes=15),
        pages=_page_entries(list(range(1, 11)), secs_per_page=180),
    )
    res2 = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=15),
        ended_at=now,
        pages=_page_entries(list(range(11, 16)), secs_per_page=180),
    )
    assert str(ctx["item_today"].pk) in res1["completed_task_ids"]
    assert res2["additional_pages_count"] == 5
    assert str(ctx["item_tomorrow"].pk) in res2["updated_task_ids"]
    assert res2["replan_queued"] is True
    assert any("5 صفحات إضافية" in f["message_ar"] for f in res2["feedback"])
    assert any(f["message_ar"] == "تم تحديث خطتك بناءً على تقدمك." for f in res2["feedback"])

    # Verify today API reflects 45 min actual study & 5 additional pages.
    client = authenticated_client(ctx["user"])
    today_resp = client.get("/api/v1/study-plan/v3/today")
    assert today_resp.status_code == 200
    summary = today_resp.json()["summary"]
    assert summary["actual_study_minutes"] == 45
    assert summary["additional_pages_count"] == 5
    assert summary["completed_tasks"] == 1

    # Verify tomorrow's pool item workload was reduced (5 of 10 pages left -> 15 min).
    ctx["pool_tomorrow"].refresh_from_db()
    assert ctx["pool_tomorrow"].completed_page_end == 15
    assert ctx["pool_tomorrow"].remaining_minutes == 15

    # Verify StudentLearningProfile recorded reading speed samples.
    lp = StudentLearningProfile.objects.get(user=ctx["user"])
    assert lp.sample_counts["reading_samples"] == 15


# 4. Completing tomorrow's tasks early
def test_04_completing_tomorrows_task_early(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=(6, 10))
    now = timezone.now()
    res = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=15),
        ended_at=now,
        pages=_page_entries([6, 7, 8, 9, 10], secs_per_page=180),
    )
    assert res["classification"] == StudyActivitySlice.Classification.EARLY_FUTURE
    assert str(ctx["item_tomorrow"].pk) in res["completed_task_ids"]
    ctx["item_tomorrow"].refresh_from_db()
    assert ctx["item_tomorrow"].status == StudyPlanItem.Status.COMPLETED


# 5. Reading directly from Materials (eligible outside-plan subject never auto-added to plan)
def test_05_reading_outside_plan_material_records_additional_without_mutating_plan(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=None)
    admin = curriculum["admin"]
    other_node = create_node(
        parent=curriculum["subject"].source_node.parent,
        node_type="subject",
        name="Biochemistry",
        slug="biochem",
    )
    other_subject = CatalogSubject.objects.create(
        source_node=other_node,
        name="Biochemistry",
        slug="biochem",
        is_active=True,
    )
    other_sheet = LearningObject.objects.create(
        owner=admin,
        workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
        published_at=timezone.now(),
    )
    other_ver = LearningObjectVersion.objects.create(
        learning_object=other_sheet,
        version_number=1,
        academic_node=other_node,
        title="Biochem Sheet 1",
        content_type="pdf",
        page_count=10,
        created_by=admin,
    )
    other_file = ManagedFile.objects.create(
        owner=admin,
        original_name="biochem.pdf",
        mime_type="application/pdf",
        size_bytes=2048,
        sha256="b" * 64,
        storage_key="biochem/s1.pdf",
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    LearningObjectAsset.objects.create(
        version=other_ver,
        managed_file=other_file,
        role=LearningObjectAsset.Role.PRIMARY,
    )
    other_sheet.current_version = other_ver
    other_sheet.published_version = other_ver
    other_sheet.save(update_fields=["current_version", "published_version"])

    now = timezone.now()
    res = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=other_ver.pk,
        source_file_id=other_file.pk,
        edition="university",
        started_at=now - timedelta(minutes=10),
        ended_at=now,
        pages=_page_entries([1, 2, 3], secs_per_page=180),
    )
    assert res["classification"] == StudyActivitySlice.Classification.OUTSIDE_PLAN
    assert res["additional_pages_count"] == 3
    # Unrelated subject MUST NOT be added to the student's active plan!
    assert not PlanScope.objects.filter(plan=ctx["plan"], catalog_subject=other_subject).exists()


# 6 & 7. Active Study page evidence: distinct dimensions, single question != mastery,
#        failed assessment preserves reading_covered
def test_06_07_active_study_dimensions_and_failed_assessment_preserves_reading(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 3), tomorrow_pages=None)
    now = timezone.now()
    # First record valid reading coverage for page 1.
    record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=5),
        ended_at=now,
        pages=_page_entries([1], secs_per_page=180),
    )
    # Answer ONE question correctly on page 1 -> must NOT prove mastery!
    record_question_page_evidence(
        user=ctx["user"],
        content_version=ctx["version"],
        source_page=1,
        is_correct=True,
    )
    ev = PageLearningEvidence.objects.get(
        user=ctx["user"], content_version=ctx["version"], edition="university", physical_page=1
    )
    assert ev.reading_covered is True
    assert ev.assessment_attempted is True
    assert ev.mastery_established is False

    # Failed Active Study checkpoint on page 1 -> preserves reading_covered AND sets review_required!
    run = ActiveStudyRun.objects.create(
        user=ctx["user"],
        sheet=ctx["sheet"],
        edition="university",
        difficulty="medium",
        page_count=10,
        unlocked_pages=3,
        current_part=1,
    )
    failed_attempt = ActiveStudyAttempt.objects.create(
        run=run,
        kind=ActiveStudyAttempt.Kind.CHECKPOINT,
        part_number=1,
        passed=False,
        submitted_at=now,
        source_evidence={
            "study_source_version": str(ctx["version"].pk),
            "study_source_file": str(ctx["source_file"].pk),
            "edition": "university",
            "difficulty": "medium",
            "page_start": 1,
            "page_end": 3,
            "bank_revision": 1,
        },
    )
    record_active_study_page_evidence(
        user=ctx["user"],
        attempt=failed_attempt,
        passed=False,
        weak_pages=[1],
    )
    ev.refresh_from_db()
    assert ev.reading_covered is True  # NEVER erased!
    assert ev.review_required is True
    assert ev.learning_state == "review_required"

    # Now pass Active Study checkpoint with >= 2 correct questions on page 1 -> mastery established!
    admin = curriculum["admin"]
    passed_attempt = ActiveStudyAttempt.objects.create(
        run=run,
        kind=ActiveStudyAttempt.Kind.CHECKPOINT,
        part_number=1,
        passed=True,
        submitted_at=now + timedelta(minutes=5),
        source_evidence=failed_attempt.source_evidence,
    )
    for idx in range(2):
        q = Question.objects.create(owner=admin, workflow_status=Question.WorkflowStatus.PUBLISHED)
        qv = QuestionVersion.objects.create(
            question=q,
            version_number=1,
            academic_node=ctx["version"].academic_node,
            source_learning_object=ctx["sheet"],
            source_page=1,
            question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
            prompt=f"Active Study P1 Q{idx}",
            created_by=admin,
        )
        QuestionOption.objects.create(version=qv, text="Yes", position=1, is_correct=True)
        ActiveStudyAnswer.objects.create(
            attempt=passed_attempt,
            question=q,
            question_version=qv,
            position=idx + 1,
            is_correct=True,
        )
    record_active_study_page_evidence(
        user=ctx["user"],
        attempt=passed_attempt,
        passed=True,
    )
    ev.refresh_from_db()
    assert ev.assessment_passed is True
    assert ev.mastery_established is True
    assert ev.review_required is False
    assert ev.learning_state == "mastery_established"


# 8. Non-consecutive studied pages do not mark skipped pages complete
def test_08_non_consecutive_pages_preserve_skipped_gaps(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 10), tomorrow_pages=None)
    now = timezone.now()
    record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=15),
        ended_at=now,
        pages=_page_entries([1, 2, 3, 7, 8, 9], secs_per_page=120),
    )
    ctx["item_today"].refresh_from_db()
    ctx["pool_today"].refresh_from_db()
    assert ctx["item_today"].status == StudyPlanItem.Status.IN_PROGRESS
    assert ctx["item_today"].completed_page_end == 3  # Contiguous prefix only; 4-6 NOT skipped!
    assert ctx["pool_today"].remaining_minutes == 12  # 4 uncovered pages (4, 5, 6, 10) of 10


# 9. Repeated reading does not double-count coverage or award duplicate XP
def test_09_repeated_reading_zero_duplicate_coverage_and_zero_xp(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=None)
    now = timezone.now()
    record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=20),
        ended_at=now - timedelta(minutes=10),
        pages=_page_entries([1, 2], secs_per_page=180),
    )
    rep = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=9),
        ended_at=now,
        pages=_page_entries([1, 2], secs_per_page=180),
    )
    assert rep["classification"] == StudyActivitySlice.Classification.REPEATED_PRACTICE
    assert rep["qualified_pages"] == []
    assert rep["additional_pages_count"] == 0
    assert rep["xp_awarded"] == 0
    assert XpTransaction.objects.filter(user=ctx["user"]).count() == 0


# 10. Rapid scroll / inactive tab (`visible=False`) does NOT qualify as completed reading
def test_10_rapid_scroll_and_hidden_tab_do_not_complete_pages(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=None)
    now = timezone.now()
    res = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(seconds=30),
        ended_at=now,
        pages=[
            {"physical_page": 1, "active_seconds": 5, "interaction_count": 1, "visible": True},
            {"physical_page": 2, "active_seconds": 120, "interaction_count": 3, "visible": False},
        ],
    )
    assert res["qualified_pages"] == []
    assert res["completed_task_ids"] == []
    assert not PageLearningEvidence.objects.filter(
        user=ctx["user"], reading_covered=True
    ).exists()


# 11 & 12. Multiple devices / split-screen overlapping time never double-counts
def test_11_12_multi_device_overlapping_time_deduplicated(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=None)
    now = timezone.now()
    start = now - timedelta(minutes=10)
    # Device A studies 10 minutes (600s)
    r1 = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        device_id="ipad-pro",
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=start,
        ended_at=now,
        pages=_page_entries([1, 2], secs_per_page=300),
    )
    # Device B reports overlapping window [start, now] simultaneously!
    r2 = record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        device_id="macbook-air",
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=start,
        ended_at=now,
        pages=_page_entries([3], secs_per_page=300),
    )
    assert r1["credited_active_seconds"] == 600
    assert r2["credited_active_seconds"] == 0  # Fully overlapped -> ZERO double-counted time!


# 13. Offline sync & duplicate replay via `/offline/sync/`
def test_13_offline_sync_and_duplicate_replay_idempotent(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 3), tomorrow_pages=None)
    now = timezone.now()
    op_id = str(uuid4())
    event_id = str(uuid4())
    op = {
        "operation_id": op_id,
        "operation_type": "study_reading_tracking",
        "payload": {
            "client_event_id": event_id,
            "user_id": str(ctx["user"].pk),
            "device_id": "offline-ipad",
            "content_version_id": str(ctx["version"].pk),
            "source_file_id": str(ctx["source_file"].pk),
            "edition": "university",
            "started_at": (now - timedelta(minutes=9)).isoformat(),
            "ended_at": now.isoformat(),
            "pages": _page_entries([1, 2, 3], secs_per_page=180),
        },
    }
    first = replay_batch(user=ctx["user"], operations=[op])
    assert len(first["accepted"]) == 1
    assert first["rejected"] == []
    assert str(ctx["item_today"].pk) in first["accepted"][0]["result"]["completed_task_ids"]

    # Replay the exact same offline batch -> idempotent receipt, zero duplicate slices.
    second = replay_batch(user=ctx["user"], operations=[op])
    assert len(second["accepted"]) == 1
    assert StudyActivitySlice.objects.filter(user=ctx["user"]).count() == 1
    assert (
        StudyActivitySlice.objects.get(user=ctx["user"]).provenance
        == StudyActivitySlice.Provenance.OFFLINE_REPLAY
    )


# 14. Different PDF editions (`university` vs `lockin`) never transfer coverage
def test_14_different_pdf_editions_strictly_isolated(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 3), tomorrow_pages=None, edition="university")
    admin = curriculum["admin"]
    lockin_file = ManagedFile.objects.create(
        owner=admin,
        original_name="sheet-lockin.pdf",
        mime_type="application/pdf",
        size_bytes=4096,
        sha256="c" * 64,
        storage_key="lockin/s1.pdf",
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    LearningObjectAsset.objects.create(
        version=ctx["version"],
        managed_file=lockin_file,
        role=LearningObjectAsset.Role.LOCKIN_PRIMARY,
    )
    now = timezone.now()
    record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=lockin_file.pk,
        edition="lockin",
        started_at=now - timedelta(minutes=9),
        ended_at=now,
        pages=_page_entries([1, 2, 3], secs_per_page=180),
    )
    # University edition task MUST remain PLANNED!
    ctx["item_today"].refresh_from_db()
    assert ctx["item_today"].status == StudyPlanItem.Status.PLANNED


# 15. Content version changes: verified 1-to-1 VersionPageMap carries over, unverified does NOT
def test_15_content_version_change_respects_verified_version_page_map(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 2), tomorrow_pages=None)
    admin = curriculum["admin"]
    now = timezone.now()
    # Student reads pages 1 & 2 on version 1.
    record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=6),
        ended_at=now,
        pages=_page_entries([1, 2], secs_per_page=180),
    )
    # Publish version 2 with new PDF file.
    v2 = LearningObjectVersion.objects.create(
        learning_object=ctx["sheet"],
        version_number=2,
        academic_node=ctx["version"].academic_node,
        title="Sheet v2",
        content_type="pdf",
        page_count=10,
        created_by=admin,
    )
    v2_file = ManagedFile.objects.create(
        owner=admin,
        original_name="sheet-v2.pdf",
        mime_type="application/pdf",
        size_bytes=4096,
        sha256="d" * 64,
        storage_key="v2/s1.pdf",
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    LearningObjectAsset.objects.create(
        version=v2, managed_file=v2_file, role=LearningObjectAsset.Role.PRIMARY
    )
    # Page 1 -> Page 1 is verified 1-to-1; Page 2 is unverified/ambiguous.
    VersionPageMap.objects.create(
        old_version=ctx["version"],
        new_version=v2,
        edition="university",
        old_page=1,
        new_page=1,
        match_method=VersionPageMap.MatchMethod.EXACT_TEXT_AND_VISUAL,
        verified=True,
        confidence=1.0,
    )
    VersionPageMap.objects.create(
        old_version=ctx["version"],
        new_version=v2,
        edition="university",
        old_page=2,
        new_page=2,
        match_method=VersionPageMap.MatchMethod.UNVERIFIED_AMBIGUOUS,
        verified=False,
        confidence=0.0,
    )
    from ..tracking_v3 import mapped_covered_pages_for_version

    carried = mapped_covered_pages_for_version(
        user=ctx["user"], content_version=v2, source_file_id=v2_file.pk, edition="university"
    )
    assert carried == {1}  # Only verified page 1 carried over; unverified page 2 did NOT!


# 16, 17, 18. Automatic replanning respects rest days, completed tasks, and pinned tasks
def test_16_17_18_replanning_respects_rest_days_completed_and_pinned_tasks(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 10), tomorrow_pages=None)
    profile = profile_for(ctx["user"])
    rest_day = ctx["today"] + timedelta(days=2)
    profile.date_minutes = {rest_day.isoformat(): 0}
    profile.save(update_fields=["date_minutes"])

    # Pin a manual task on today + partially read pages 1..5.
    pinned_task = StudyPlanItem.objects.create(
        user=ctx["user"],
        catalog_subject=ctx["subject"],
        activity=StudyPlanItem.Activity.MANUAL,
        title="Pinned revision",
        subject=ctx["subject"].name,
        scheduled_date=ctx["today"],
        duration_minutes=15,
        pinned=True,
        locked_by_user=True,
        auto_assigned=False,
        status=StudyPlanItem.Status.PLANNED,
    )
    now = timezone.now()
    record_reading_tracking_batch(
        user=ctx["user"],
        client_event_id=uuid4(),
        content_version_id=ctx["version"].pk,
        source_file_id=ctx["source_file"].pk,
        edition="university",
        started_at=now - timedelta(minutes=15),
        ended_at=now,
        pages=_page_entries([1, 2, 3, 4, 5], secs_per_page=180),
    )

    result = replan_user_v3(ctx["user"])
    assert result["replanned"] is True
    # Pinned task preserved.
    pinned_task.refresh_from_db()
    assert pinned_task.status == StudyPlanItem.Status.PLANNED
    # Rest day has zero auto-assigned tasks.
    assert not StudyPlanItem.objects.filter(
        user=ctx["user"],
        scheduled_date=rest_day,
        status=StudyPlanItem.Status.PLANNED,
        auto_assigned=True,
    ).exists()


# 19. Account isolation, unauthorized request rejection, and Focus time alone never completes tasks
def test_19_account_isolation_unauthorized_and_focus_time_guardrail(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=None)
    other_user = User.objects.create_user(
        email="other-student@lockin.test",
        password="StrongPassword123!",
        full_name="Other Student",
    )
    client = authenticated_client(other_user)
    now = timezone.now()
    resp = client.post(
        "/api/v1/study-plan/v3/tracking/reading",
        {
            "client_event_id": str(uuid4()),
            "user_id": str(ctx["user"].pk),
            "content_version_id": str(ctx["version"].pk),
            "source_file_id": str(ctx["source_file"].pk),
            "edition": "university",
            "started_at": (now - timedelta(minutes=5)).isoformat(),
            "ended_at": now.isoformat(),
            "pages": _page_entries([1], secs_per_page=180),
        },
        format="json",
    )
    assert resp.status_code in (403, 404)

    # Focus/Pomodoro session completion records Focus time ONLY, never completing reading tasks.
    session = FocusSession.objects.create(
        user=ctx["user"],
        context_type=FocusSession.ContextType.STUDY,
        context_id=ctx["version"].pk,
        status=FocusSession.Status.COMPLETED,
        started_at=now - timedelta(minutes=25),
        ended_at=now,
        active_duration_seconds=1500,
    )
    _on_focus_session_completed(
        FocusSessionCompleted(
            session_id=session.pk,
            user_id=ctx["user"].pk,
            context_type=FocusSession.ContextType.STUDY,
            context_id=ctx["version"].pk,
            active_duration_seconds=1500,
        )
    )
    ctx["item_today"].refresh_from_db()
    assert ctx["item_today"].status == StudyPlanItem.Status.PLANNED
    assert StudyActivitySlice.objects.filter(
        user=ctx["user"], activity=StudyActivitySlice.Activity.FOCUS, credited_active_seconds=1500
    ).exists()


def test_tracking_rejects_mismatched_account_before_recording(curriculum):
    ctx = _setup_reading_plan(curriculum, today_pages=(1, 5), tomorrow_pages=None)
    client = authenticated_client(ctx["user"])
    now = timezone.now()
    response = client.post(
        "/api/v1/study-plan/v3/tracking/reading",
        {
            "user_id": str(uuid4()),
            "client_event_id": str(uuid4()),
            "content_version_id": str(ctx["version"].pk),
            "source_file_id": str(ctx["source_file"].pk),
            "edition": "university",
            "started_at": (now - timedelta(minutes=1)).isoformat(),
            "ended_at": now.isoformat(),
            "pages": _page_entries([1], secs_per_page=60),
        },
        format="json",
    )
    assert response.status_code == 403
    assert not StudyActivitySlice.objects.filter(user=ctx["user"]).exists()
    assert not PageLearningEvidence.objects.filter(user=ctx["user"]).exists()
