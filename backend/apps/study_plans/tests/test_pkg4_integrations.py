"""PKG-4 (SP17-SP24) tests: 80% Active Study, remediation, sampler, review, PDF map, mastery."""

from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from uuid import uuid4

import pytest
from django.utils import timezone
from pypdf import PdfWriter

from apps.files.models import ManagedFile
from apps.focus.managed_active_study import (
    ACTIVE_STUDY_PASS_PERCENT,
    passes_active_study,
    required_pass_score,
)
from apps.progress.selectors import learning_dashboard
from apps.questions.models import Question, QuestionAnswer, QuestionOption, QuestionVersion
from apps.review.models import ReviewItem
from apps.review.policy import horizon_review_interval_days, next_review_at
from apps.xp.models import XpTransaction

from ..integrations_v3 import (
    SUPPORTED_V3_ACTIVITIES,
    reconcile_question_answer,
    record_question_retry_zero_xp,
    resolve_sheet_capabilities,
)
from ..mastery_v3 import (
    compute_bayesian_mastery,
    compute_readiness_score,
    compute_subject_mastery_snapshot,
    determine_sheet_state,
)
from ..models import StudyPlanItem
from ..page_mapping_v3 import build_strict_version_page_map, fingerprint_pdf_bytes
from ..question_sampler_v3 import sample_stratified_questions
from ..remediation_v3 import handle_active_study_failure, reset_remediation_on_pass
from ..services import plan_today, profile_for
from ..v3_models import (
    CohortRolloutRule,
    MasterySnapshot,
    PlanScopeExclusion,
    StudyPlan,
    TaskPoolItem,
)
from ..v3_services import create_study_plan
from . import test_foundation as fixtures
from .test_api import authenticated_client
from .test_reading_preview import setup_plan

curriculum = fixtures.curriculum
pytestmark = pytest.mark.django_db


def _make_pdf_bytes(page_specs: list[tuple[int, int]]) -> bytes:
    """Create a real multi-page PDF with distinct page dimensions so visual hashes differ."""
    writer = PdfWriter()
    for w, h in page_specs:
        writer.add_blank_page(width=w, height=h)
    buf = BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _create_questions(curriculum, *, count_per_bucket: int = 4) -> list[Question]:
    admin = curriculum["admin"]
    sheet = curriculum["sheet"]
    node = sheet.published_version.academic_node
    created: list[Question] = []
    for source_kind in (QuestionVersion.SourceKind.EXAM, QuestionVersion.SourceKind.AI_SHEET):
        for diff in (
            QuestionVersion.Difficulty.EASY,
            QuestionVersion.Difficulty.MEDIUM,
            QuestionVersion.Difficulty.HARD,
        ):
            for idx in range(count_per_bucket):
                q = Question.objects.create(
                    owner=admin,
                    workflow_status=Question.WorkflowStatus.PUBLISHED,
                    published_at=timezone.now(),
                )
                ver = QuestionVersion.objects.create(
                    question=q,
                    version_number=1,
                    academic_node=node,
                    source_learning_object=sheet,
                    question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
                    prompt=f"{source_kind} {diff} q{idx}",
                    difficulty=diff,
                    source_kind=source_kind,
                    metadata={"source": source_kind},
                    created_by=admin,
                )
                QuestionOption.objects.create(version=ver, text="A", position=1, is_correct=True)
                QuestionOption.objects.create(version=ver, text="B", position=2, is_correct=False)
                q.current_version = ver
                q.published_version = ver
                q.save(update_fields=["current_version", "published_version"])
                created.append(q)
    return created


def test_t04_global_80_percent_active_study_threshold_boundaries():
    assert ACTIVE_STUDY_PASS_PERCENT == 80
    # Exact boundary checks: 79% fails, 80% passes, 1/1 passes, 0/0 fails.
    assert passes_active_study(79, 100) is False
    assert passes_active_study(80, 100) is True
    assert passes_active_study(1, 1) is True
    assert passes_active_study(0, 0) is False
    assert passes_active_study(3, 4) is False  # 75%
    assert passes_active_study(4, 5) is True  # 80%
    assert passes_active_study(11, 15) is False  # 73.3%
    assert passes_active_study(12, 15) is True  # 80%
    assert passes_active_study(39, 50) is False  # 78%
    assert passes_active_study(40, 50) is True  # 80%
    assert required_pass_score(15) == 12
    assert required_pass_score(50) == 40
    assert required_pass_score(1) == 1


def test_t05_remediation_3_fail_cap_and_zero_xp_retry(curriculum):
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]
    version = sheet.published_version
    today = plan_today(profile_for(user))

    create_study_plan(
        user,
        {
            "title": "Remediation Plan",
            "target_date": today + timedelta(days=10),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )

    # 1st & 2nd failures create/refresh remedial pool item without capping.
    r1 = handle_active_study_failure(
        user, sheet=sheet, catalog_subject=subject, content_version=version, weak_pages=[3, 4]
    )
    assert r1["consecutive_failures"] == 1
    assert r1["remediation_capped"] is False
    assert r1["mastery_claimed"] is False

    r2 = handle_active_study_failure(
        user, sheet=sheet, catalog_subject=subject, content_version=version, weak_pages=[3, 4]
    )
    assert r2["consecutive_failures"] == 2
    assert r2["remediation_capped"] is False

    # 3rd consecutive failure caps loop, switches to alternative, and never claims mastery!
    r3 = handle_active_study_failure(
        user, sheet=sheet, catalog_subject=subject, content_version=version, weak_pages=[3, 4]
    )
    assert r3["consecutive_failures"] == 3
    assert r3["remediation_capped"] is True
    assert r3["state"] == TaskPoolItem.State.REMEDIATION_CAPPED
    assert r3["alternative"] is not None
    assert r3["mastery_claimed"] is False

    # Passing later resolves active remedial items.
    cleared = reset_remediation_on_pass(user, sheet_id=sheet.pk)
    assert cleared == 1

    # Question retry log records outcome with ZERO duplicate XP.
    questions = _create_questions(curriculum, count_per_bucket=1)
    q = questions[0]
    QuestionAnswer.objects.create(
        user=user,
        question=q,
        version=q.published_version,
        selected_option_ids=[],
        is_correct=False,
        xp_awarded=0,
        answered_at=timezone.now(),
    )
    xp_before = XpTransaction.objects.filter(user=user).count()
    retry_res = record_question_retry_zero_xp(
        user=user, question=q, selected_option_ids=[], is_correct=True
    )
    assert retry_res["recorded"] is True
    assert retry_res["already_answered"] is True
    assert retry_res["xp_awarded"] == 0
    assert XpTransaction.objects.filter(user=user).count() == xp_before

    # A server answer cannot complete an unlinked task that has no exact batch.
    open_item = StudyPlanItem.objects.create(
        user=user,
        title="Sheet Questions",
        catalog_subject=subject,
        content_version=version,
        activity=StudyPlanItem.Activity.QUESTIONS,
        scheduled_date=today,
        duration_minutes=20,
    )
    answer = QuestionAnswer.objects.get(question=q, user=user)
    reconcile_question_answer(user_id=user.pk, answer_id=answer.pk)
    open_item.refresh_from_db()
    assert open_item.status == StudyPlanItem.Status.PLANNED


def test_t09_stratified_sampler_past_years_anti_join_and_exact_batch_route(curriculum):
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    sheet = curriculum["sheet"]
    subject = curriculum["subject"]
    version = sheet.published_version
    questions = _create_questions(curriculum, count_per_bucket=4)  # 24 questions total

    # Answer 2 questions so anti-join excludes them.
    answered_ids = {questions[0].id, questions[1].id}
    for q in questions[:2]:
        QuestionAnswer.objects.create(
            user=user,
            question=q,
            version=q.published_version,
            selected_option_ids=[],
            is_correct=True,
            xp_awarded=0,
            answered_at=timezone.now(),
        )

    # Weak level -> majority easy + >=50% past-years exams, excluding already-answered!
    weak_batch = sample_stratified_questions(
        user=user, sheet_id=sheet.pk, batch_size=10, student_level="weak", rescue_mode=False
    )
    assert len(weak_batch.question_ids) == 10
    assert answered_ids.isdisjoint({q_id for q_id in weak_batch.question_ids})
    assert weak_batch.counts_by_source["exam"] >= 5
    assert weak_batch.counts_by_difficulty["easy"] >= weak_batch.counts_by_difficulty["hard"]

    # Rescue mode boosts past-years share (>=75% when available).
    rescue_batch = sample_stratified_questions(
        user=user, sheet_id=sheet.pk, batch_size=10, student_level="excellent", rescue_mode=True
    )
    assert rescue_batch.counts_by_source["exam"] >= 7
    assert rescue_batch.counts_by_difficulty["hard"] >= rescue_batch.counts_by_difficulty["easy"]

    # Exact batch launch via CatalogSheetQuestionListView (?plan_task= and ?question_ids=).
    chosen_three = list(weak_batch.question_ids[:3])
    task = StudyPlanItem.objects.create(
        user=user,
        title="Sampled Batch",
        catalog_subject=subject,
        content_version=version,
        activity=StudyPlanItem.Activity.QUESTIONS,
        question_ids=chosen_three,
        scheduled_date=plan_today(profile_for(user)),
        duration_minutes=20,
    )
    client = authenticated_client(user)
    resp_task = client.get(f"/api/v1/catalog/sheets/{sheet.pk}/questions?plan_task={task.pk}")
    assert resp_task.status_code == 200
    assert [row["id"] for row in resp_task.json()["results"]] == chosen_three

    resp_ids = client.get(
        f"/api/v1/catalog/sheets/{sheet.pk}/questions?question_ids={','.join(reversed(chosen_three))}"
    )
    assert resp_ids.status_code == 200
    assert [row["id"] for row in resp_ids.json()["results"]] == list(reversed(chosen_three))


def test_t14_horizon_aware_review_and_authoritative_dashboard(curriculum):
    user = curriculum["user"]
    now = datetime(2026, 5, 1, 10, 0, tzinfo=UTC)
    # Horizon compression never exceeds exam date.
    exam_in_5 = date(2026, 5, 6)
    nxt = next_review_at(reviewed_at=now, mastery_level=3, exam_date=exam_in_5)
    assert nxt.date() < exam_in_5
    assert horizon_review_interval_days(mastery_level=3, days_until_exam=5) == 2  # floor(5*0.45)=2

    # learning_dashboard reads authoritative apps.review.models.ReviewItem.
    questions = _create_questions(curriculum, count_per_bucket=1)
    q = questions[0]
    ReviewItem.objects.create(
        user=user,
        canonical_key=f"q:{q.pk}",
        question=q,
        last_question_version=q.published_version,
        subject=q.published_version.academic_node,
        subject_key="subj",
        subject_label_snapshot="Subj",
        source_type=ReviewItem.SourceType.SHEET,
        state=ReviewItem.State.ACTIVE,
        next_review_at=timezone.now() - timedelta(hours=1),
        first_mistake_at=timezone.now() - timedelta(days=2),
        last_mistake_at=timezone.now() - timedelta(days=1),
    )
    dash = learning_dashboard(user=user)
    assert any(row["question_id"] == q.pk for row in dash["review_due"])


def test_t15_pdf_page_fingerprinting_and_strict_1_to_1_version_map(curriculum):
    setup_plan(curriculum, pages=3)
    user = curriculum["user"]
    sheet = curriculum["sheet"]
    old_ver = sheet.published_version

    # Old PDF: page 1 (200x300), page 2 (200x400), page 3 (200x500)
    old_bytes = _make_pdf_bytes([(200, 300), (200, 400), (200, 500)])
    # New PDF: p1 shifted to p2 (identical), p2 duplicated (ambiguous), p3 visually altered
    new_bytes = _make_pdf_bytes([(200, 400), (200, 300), (200, 400), (200, 999)])

    f_old = ManagedFile.objects.create(
        owner=user,
        kind=ManagedFile.Kind.PDF,
        blob=f"managed/pdf/sp23-old-{uuid4().hex}.pdf",
        original_name="old.pdf",
        content_type="application/pdf",
        size_bytes=len(old_bytes),
        checksum_sha256="a" * 64,
    )
    f_new = ManagedFile.objects.create(
        owner=user,
        kind=ManagedFile.Kind.PDF,
        blob=f"managed/pdf/sp23-new-{uuid4().hex}.pdf",
        original_name="new.pdf",
        content_type="application/pdf",
        size_bytes=len(new_bytes),
        checksum_sha256="b" * 64,
    )
    fingerprint_pdf_bytes(f_old, old_bytes)
    fingerprint_pdf_bytes(f_new, new_bytes)

    mapped = build_strict_version_page_map(
        old_version=old_ver, new_version=old_ver, old_file=f_old, new_file=f_new
    )
    by_old = {m["old_page"]: m for m in mapped["mappings"]}
    # Page 1 uniquely matched page 2 -> verified!
    assert by_old[1]["verified"] is True
    assert by_old[1]["new_page"] == 2
    # Page 2 duplicated in new PDF -> ambiguous (requires confirmation)!
    assert by_old[2]["verified"] is False
    assert by_old[2]["new_page"] is None
    # Page 3 visually changed -> unverified!
    assert by_old[3]["verified"] is False
    assert mapped["requires_confirmation"] is True


def test_reading_evidence_follows_the_same_pdf_across_catalog_revisions(curriculum):
    from apps.content.models import CatalogDocument, LearningObjectAsset, LearningObjectVersion

    from ..models import StudyEvidence
    from .test_pkg2_domain import _enable_v3_for_user
    from .test_v3_curriculum import setup_catalog_plan

    user, sheet, subject, admin = (curriculum[key] for key in ("user", "sheet", "subject", "admin"))
    _enable_v3_for_user(user)
    today = plan_today(setup_catalog_plan(curriculum, pages=4))
    original = sheet.published_version
    original_file = original.assets.get(role="primary").managed_file
    StudyEvidence.objects.create(
        user=user,
        content_version=original,
        source_file=original_file,
        page_start=1,
        page_end=2,
        client_request_id=uuid4(),
        occurred_on=today,
    )

    def publish_revision(number, file):
        version = LearningObjectVersion.objects.create(
            learning_object=sheet,
            version_number=number,
            academic_node=original.academic_node,
            content_type=original.content_type,
            page_count=4,
            title=f"Sheet version {number}",
            created_by=admin,
        )
        LearningObjectAsset.objects.create(version=version, role="primary", managed_file=file)
        CatalogDocument.objects.create(
            material_slug=subject.material_slug,
            sheet_slug=f"test-v{number}",
            version=version,
            managed_file=file,
        )
        sheet.current_version = sheet.published_version = version
        sheet.save(update_fields=["current_version", "published_version"])

    publish_revision(2, original_file)
    create_study_plan(
        user,
        {
            "title": "Edition coverage",
            "target_date": today + timedelta(days=6),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    scheduled_reading = StudyPlanItem.objects.filter(
        user=user, activity="reading", status="planned"
    )
    assert list(scheduled_reading.values_list("page_start", "page_end")) == [(3, 4)]
    snapshot = compute_subject_mastery_snapshot(user=user, subject=subject, sheets=[sheet])
    assert snapshot["verified_coverage_pct"] == 50.0

    new_file = ManagedFile.objects.create(
        owner=admin,
        kind=ManagedFile.Kind.PDF,
        blob=f"managed/pdf/replacement-{uuid4().hex}.pdf",
        original_name="replacement.pdf",
        content_type="application/pdf",
        size_bytes=100,
        checksum_sha256="c" * 64,
        pdf_page_count=4,
    )
    publish_revision(3, new_file)
    client = authenticated_client(user)
    assert client.post("/api/v1/study-plan/v3/replan", {}, format="json").status_code == 200
    assert list(scheduled_reading.values_list("page_start", "page_end")) == [(1, 4)]
    snapshot = compute_subject_mastery_snapshot(user=user, subject=subject, sheets=[sheet])
    assert snapshot["verified_coverage_pct"] == 0.0


def test_t06_t24_mastery_separation_and_zero_flashcards_in_capabilities(curriculum):
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    subject = curriculum["subject"]
    sheet = curriculum["sheet"]

    # T24: No flash cards anywhere in supported activities or sheet capabilities.
    assert "flashcards" not in SUPPORTED_V3_ACTIVITIES
    assert "flash_cards" not in SUPPORTED_V3_ACTIVITIES
    caps = resolve_sheet_capabilities(sheet=sheet, catalog_subject=subject, include_companion=True)
    assert "flashcards" not in caps.available_activities
    assert "reading" in caps.available_activities

    # T06: Bayesian mastery < 10 samples -> insufficient_data & mastery_score=None.
    small = compute_bayesian_mastery([(True, 0.0)] * 5)
    assert small.confidence == MasterySnapshot.Confidence.INSUFFICIENT
    assert small.mastery_score is None

    # >= 10 samples with recency decay produces bounded mastery score & level.
    strong = compute_bayesian_mastery([(True, 1.0)] * 12)
    assert strong.mastery_score is not None and strong.mastery_score > 75.0
    assert strong.confidence == MasterySnapshot.Confidence.LOW
    assert (
        determine_sheet_state(
            has_reading_evidence=True,
            reading_complete=True,
            active_study_passed=True,
            practice_sample=12,
            mastery_score=85.0,
        )
        == MasterySnapshot.SheetState.MASTERED
    )
    assert (
        compute_readiness_score(
            verified_coverage_pct=80.0,
            mastery_score=85.0,
            active_study_pass_rate_pct=100.0,
            review_health_pct=90.0,
        )
        == 86.0
    )

    # External exclusion shows up in declared_external_pct, NEVER claims mastery_score!
    today = plan_today(profile_for(user))
    p = StudyPlan.objects.get(
        pk=create_study_plan(
            user,
            {
                "title": "External Sheet Plan",
                "target_date": today + timedelta(days=10),
                "scopes": [{"catalog_subject_id": subject.pk}],
            },
        )["id"]
    )
    PlanScopeExclusion.objects.create(
        plan=p, sheet=sheet, reason=PlanScopeExclusion.Reason.STUDIED_EXTERNALLY
    )
    snap = compute_subject_mastery_snapshot(
        user=user, subject=subject, sheets=[sheet], persist=True
    )
    assert snap["declared_external_pct"] == 100.0
    assert snap["verified_coverage_pct"] == 0.0
    assert snap["mastery_score"] is None
    assert snap["confidence"] == MasterySnapshot.Confidence.INSUFFICIENT

    # Analytics API returns the subject snapshot cleanly.
    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    client = authenticated_client(user)
    resp = client.get("/api/v1/study-plan/v3/analytics")
    assert resp.status_code == 200
    assert len(resp.json()["subjects"]) >= 1


def test_v3_declared_progress_does_not_create_verified_coverage(curriculum):
    setup_plan(curriculum, pages=10)
    user = curriculum["user"]
    sheet = curriculum["sheet"]
    subject = curriculum["subject"]
    version = sheet.published_version
    source_file = version.assets.get(role="primary").managed_file
    CohortRolloutRule.objects.update_or_create(cohort=user.cohort, defaults={"enabled": True})
    client = authenticated_client(user)
    item = StudyPlanItem.objects.create(
        user=user,
        content_version=version,
        source_file=source_file,
        catalog_subject=subject,
        title="Declared reading",
        scheduled_date=plan_today(profile_for(user)),
        duration_minutes=20,
        activity=StudyPlanItem.Activity.READING,
        page_start=1,
        page_end=10,
    )
    url = f"/api/v1/study-plan/v3/tasks/{item.pk}/progress"
    body = {"completed_page_end": 10, "mark_completed": True, "client_request_id": str(uuid4())}
    response = client.post(url, body, format="json")
    assert response.status_code == 200, response.json()
    item.refresh_from_db()
    assert item.evidence_source == "self_reported"
    assert item.status == StudyPlanItem.Status.COMPLETED
    snapshot = compute_subject_mastery_snapshot(user=user, subject=subject, sheets=[sheet])
    assert snapshot["verified_coverage_pct"] == 0.0
    assert snapshot["mastery_score"] is None

    # Retrying the same receipt is safe, but a new request cannot reopen completed work.
    assert client.post(url, body, format="json").status_code == 200
    assert client.post(url, {"minutes": 1}, format="json").status_code == 409

    item.status = StudyPlanItem.Status.DISMISSED
    item.save(update_fields=["status"])
    assert client.post(url, {"mark_completed": True}, format="json").status_code == 409
    manual_url = f"/api/v1/study-plan/v3/tasks/{item.pk}/complete-manual"
    assert client.post(manual_url, {}, format="json").status_code == 409
    item.refresh_from_db()
    assert item.status == StudyPlanItem.Status.DISMISSED
