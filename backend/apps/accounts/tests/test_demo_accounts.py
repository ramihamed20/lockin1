"""Tests for Lock-in Demo catalog seeding, account provisioning, and strict isolation."""

from __future__ import annotations

from datetime import timedelta

import pytest
from django.core.management import CommandError, call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.deletion_processing import begin_deletion, erase_personal_data
from apps.accounts.models import MobileSessionToken, User
from apps.accounts.tests.helpers import create_user
from apps.analytics.models import DailyActiveLearner, DailyMetric
from apps.assessments.models import Quiz
from apps.content.models import (
    ActiveStudyQuestionContent,
    ActiveStudySettings,
    CatalogSubject,
    LearningObject,
)
from apps.content.policies import can_view_learning_object
from apps.cosmetics.models import LockCoinAccount
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.education.selectors import selectable_cohorts
from apps.education.tests.helpers import create_admin
from apps.files.models import ManagedFile
from apps.focus.models import FocusSession, FocusSessionNote
from apps.notifications.models import Notification
from apps.operations_integrations.subscribers import _lesson_completed
from apps.progress.events import LessonCompleted
from apps.questions.models import Question, WrittenExam, WrittenQuestion
from apps.rankings.models import RankingDefinition, RankingEntry, RankingFact
from apps.rankings.services import build_snapshot

pytestmark = pytest.mark.django_db


def _seed_demo_catalog() -> None:
    call_command("seed_lockin_demo")


def test_seed_lockin_demo_is_idempotent_and_validates_catalog() -> None:
    _seed_demo_catalog()
    first_subjects = CatalogSubject.objects.filter(cohort__is_demo=True).count()
    first_sheets = LearningObject.objects.filter(
        published_version__academic_node__path__startswith="/lockin-demo/"
    ).count()
    first_questions = Question.objects.filter(
        published_version__academic_node__path__startswith="/lockin-demo/"
    ).count()
    first_exams = Quiz.objects.filter(
        published_version__academic_node__path__startswith="/lockin-demo/"
    ).count()
    first_written_q = WrittenQuestion.objects.filter(subject__cohort__is_demo=True).count()
    first_written_e = WrittenExam.objects.filter(subject__cohort__is_demo=True).count()
    first_as_settings = ActiveStudySettings.objects.filter(enabled=True).count()
    first_as_banks = ActiveStudyQuestionContent.objects.count()

    assert first_subjects == 8
    assert first_sheets == 12
    assert first_questions == 144
    assert first_exams == 8
    assert first_written_q == 80
    assert first_written_e == 8
    assert not WrittenExam.objects.filter(subject__cohort__is_demo=True).exclude(total=10).exists()
    assert first_as_settings == 12
    assert first_as_banks == 36

    assert {
        "demo-secondary-math",
        "demo-secondary-physics",
        "demo-university-statistics",
        "demo-university-computing",
    }.issubset(
        set(CatalogSubject.objects.filter(cohort__is_demo=True).values_list("slug", flat=True))
    )

    # Re-running must produce identical counts with zero duplication.
    _seed_demo_catalog()
    assert CatalogSubject.objects.filter(cohort__is_demo=True).count() == first_subjects
    assert (
        LearningObject.objects.filter(
            published_version__academic_node__path__startswith="/lockin-demo/"
        ).count()
        == first_sheets
    )
    assert (
        Question.objects.filter(
            published_version__academic_node__path__startswith="/lockin-demo/"
        ).count()
        == first_questions
    )
    assert (
        Quiz.objects.filter(
            published_version__academic_node__path__startswith="/lockin-demo/"
        ).count()
        == first_exams
    )
    assert WrittenQuestion.objects.filter(subject__cohort__is_demo=True).count() == first_written_q
    assert WrittenExam.objects.filter(subject__cohort__is_demo=True).count() == first_written_e

    # Validate-only mode succeeds without errors.
    call_command("seed_lockin_demo", "--validate-only")


@override_settings(ENVIRONMENT="production", DEPLOYMENT_ENVIRONMENT="", DEMO_ACCOUNTS_ENABLED=True)
def test_demo_provisioning_fails_closed_in_production() -> None:
    with pytest.raises(CommandError):
        call_command("seed_lockin_demo")

    client = APIClient()
    status_res = client.get("/api/v1/auth/demo/status")
    assert status_res.status_code == 200
    assert status_res.json()["enabled"] is False

    web_res = client.post("/api/v1/auth/demo", {"preferred_language": "en"}, format="json")
    assert web_res.status_code in (400, 403)

    mobile_res = client.post(
        "/api/v1/auth/mobile/demo",
        {"preferred_language": "ar", "platform": "android"},
        format="json",
    )
    assert mobile_res.status_code in (400, 403)


def test_mobile_demo_creates_independent_accounts_and_restores_same_tester() -> None:
    _seed_demo_catalog()
    client = APIClient()

    status_res = client.get("/api/v1/auth/demo/status")
    assert status_res.status_code == 200
    assert status_res.json()["enabled"] is True

    res_a = client.post(
        "/api/v1/auth/mobile/demo",
        {"preferred_language": "en", "platform": "android", "device_name": "Pixel 9"},
        format="json",
    )
    assert res_a.status_code == 200, res_a.content
    body_a = res_a.json()
    assert body_a["restored"] is False
    assert body_a["user"]["is_demo"] is True
    assert body_a["user"]["cohort"]["code"] == "lockin-demo"
    assert body_a["access_token"].startswith("lka_")
    assert body_a["refresh_token"].startswith("lkr_")
    assert body_a["demo_restore_token"].startswith("lkd_")

    # Second tester without restore token gets a brand-new independent account.
    res_b = client.post(
        "/api/v1/auth/mobile/demo",
        {"preferred_language": "ar", "platform": "android", "device_name": "Galaxy Tab"},
        format="json",
    )
    assert res_b.status_code == 200, res_b.content
    body_b = res_b.json()
    assert body_b["restored"] is False
    assert body_b["user"]["id"] != body_a["user"]["id"]
    assert body_b["user"]["email"] != body_a["user"]["email"]
    assert body_b["user"]["preferred_language"] == "ar"

    # Tester A restores the exact same account using their restore token.
    res_a_restore = client.post(
        "/api/v1/auth/mobile/demo",
        {
            "preferred_language": "en",
            "restore_token": body_a["demo_restore_token"],
            "platform": "android",
        },
        format="json",
    )
    assert res_a_restore.status_code == 200
    body_a_restore = res_a_restore.json()
    assert body_a_restore["restored"] is True
    assert body_a_restore["user"]["id"] == body_a["user"]["id"]

    # Bearer token authenticates /auth/session cleanly.
    authed = APIClient()
    authed.credentials(HTTP_AUTHORIZATION=f"Bearer {body_a_restore['access_token']}")
    me = authed.get("/api/v1/auth/session")
    assert me.status_code == 200
    assert me.json()["user"]["id"] == body_a["user"]["id"]
    assert MobileSessionToken.objects.filter(user_id=body_a["user"]["id"]).exists()

    # Simulated demo Lock Coins & starter notifications were seeded.
    coin_account = LockCoinAccount.objects.get(user_id=body_a["user"]["id"])
    assert coin_account.balance == 1500
    assert Notification.objects.filter(recipient_id=body_a["user"]["id"]).count() >= 2


def test_demo_isolation_blocks_production_content_and_real_cohort_visibility() -> None:
    _seed_demo_catalog()

    # Create a real university cohort + private production sheet.
    admin = create_admin(email="real.admin@lockin.local")
    real_program = AcademicProgram.objects.create(
        code="tripoli-med", name_en="Tripoli Medicine", name_ar="طب طرابلس", is_active=True
    )
    real_cohort = StudentCohort.objects.create(
        program=real_program,
        code="med-year-1",
        name_en="First Year Medicine",
        name_ar="سنة أولى طب",
        is_active=True,
        is_demo=False,
    )
    real_root = EducationNode.objects.create(
        parent=None,
        kind=EducationNode.Kind.INSTITUTION,
        title="Tripoli University",
        slug="tripoli-univ",
        path="/tripoli-univ/",
        depth=0,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    real_subject = EducationNode.objects.create(
        parent=real_root,
        kind=EducationNode.Kind.SUBJECT,
        title="Private Production Biochemistry",
        slug="private-biochem",
        path="/tripoli-univ/private-biochem/",
        depth=1,
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    real_cohort.content_nodes.add(real_subject)

    from django.core.files.base import ContentFile

    from apps.content.admin_services import create_sheet

    pdf_payload = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n%%EOF\n"
    managed = ManagedFile.objects.create(
        owner=admin,
        original_name="private.pdf",
        kind=ManagedFile.Kind.PDF,
        content_type="application/pdf",
        size_bytes=len(pdf_payload),
        checksum_sha256="a" * 64,
        validation_status=ManagedFile.ValidationStatus.READY,
        scan_status=ManagedFile.ScanStatus.NOT_CONFIGURED,
        pdf_page_count=1,
        blob=ContentFile(pdf_payload, name="private.pdf"),
    )
    private_sheet = create_sheet(
        actor=admin,
        subject=real_subject,
        managed_file=managed,
        title="Private Paid Sheet",
        summary="Production only",
        position=1,
        publish=True,
        notify_students=False,
        allow_download=False,
    )

    # Demo cohort MUST NOT appear in public signup selectable_cohorts().
    cohort_codes = set(selectable_cohorts().values_list("code", flat=True))
    assert "lockin-demo" not in cohort_codes
    assert "med-year-1" in cohort_codes

    # Provision a demo user via mobile endpoint.
    client = APIClient()
    res = client.post("/api/v1/auth/mobile/demo", {"preferred_language": "en"}, format="json")
    assert res.status_code == 200
    demo_user = User.objects.select_related("cohort").get(pk=res.json()["user"]["id"])

    demo_sheet = LearningObject.objects.filter(
        published_version__academic_node__path__startswith="/lockin-demo/"
    ).first()
    assert demo_sheet is not None

    # Demo user CAN view demo sheet, CANNOT view private production sheet
    # (even when COHORT_CONTENT_ENFORCEMENT=False).
    assert can_view_learning_object(user=demo_user, learning_object=demo_sheet) is True
    assert can_view_learning_object(user=demo_user, learning_object=private_sheet) is False

    # Real user CANNOT view demo sheet.
    real_student = create_user(
        email="real.student@lockin.local", cohort=real_cohort, with_trial=True
    )
    assert can_view_learning_object(user=real_student, learning_object=demo_sheet) is False


def test_demo_isolation_excludes_global_rankings_analytics_and_blocks_financial_mutations() -> None:
    _seed_demo_catalog()
    client = APIClient()
    res = client.post("/api/v1/auth/mobile/demo", {"preferred_language": "en"}, format="json")
    assert res.status_code == 200
    token = res.json()["access_token"]
    demo_user = User.objects.get(pk=res.json()["user"]["id"])

    # 1. Global ranking snapshots include real students and exclude demo users.
    real_student = create_user(email="real.ranked@lockin.local", with_trial=True)
    definition, _ = RankingDefinition.objects.get_or_create(
        code="global-xp-all-time",
        defaults={
            "title_en": "Global XP",
            "title_ar": "الترتيب العام",
            "metric": "learning_xp",
            "period": RankingDefinition.Period.ALL_TIME,
            "scope": "global",
            "is_active": True,
        },
    )
    import uuid

    RankingFact.objects.create(
        user=real_student,
        cohort=real_student.cohort,
        source_transaction_id=uuid.uuid4(),
        source_key="real-test-fact",
        points=250,
        category="study",
        occurred_at=timezone.now(),
        is_valid=True,
    )
    RankingFact.objects.create(
        user=demo_user,
        cohort=demo_user.cohort,
        source_transaction_id=uuid.uuid4(),
        source_key="demo-test-fact",
        points=500,
        category="study",
        occurred_at=timezone.now(),
        is_valid=True,
    )
    snapshot = build_snapshot(definition=definition)
    assert RankingEntry.objects.filter(snapshot=snapshot, user=real_student).exists()
    assert not RankingEntry.objects.filter(snapshot=snapshot, user=demo_user).exists()

    # 2. Platform analytics ignore demo actors.
    before_metrics = DailyMetric.objects.count()
    before_active = DailyActiveLearner.objects.count()
    _lesson_completed(
        LessonCompleted(
            event_id=uuid.uuid4(),
            occurred_at=timezone.now(),
            user_id=demo_user.id,
            lesson_id=uuid.uuid4(),
        )
    )
    assert DailyMetric.objects.count() == before_metrics
    assert DailyActiveLearner.objects.count() == before_active

    # 3. Financial mutation endpoints are blocked for demo users.
    authed = APIClient()
    authed.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    for endpoint in ("/api/v1/payments/intents", "/api/v1/payments/manual-libyana"):
        pay_res = authed.post(endpoint, {}, format="json")
        assert pay_res.status_code == 403, (
            f"{endpoint} returned {pay_res.status_code}: {pay_res.content!r}"
        )
        assert pay_res.json().get("error", {}).get("code") == "demo_financial_blocked" or (
            "demo" in str(pay_res.content).lower()
        )


@override_settings(DEMO_PROVISION_ATTEMPT_LIMIT=2, DEMO_PROVISION_WINDOW_SECONDS=900)
def test_demo_provisioning_is_rate_limited() -> None:
    _seed_demo_catalog()
    client = APIClient()
    assert client.post("/api/v1/auth/mobile/demo", {}, format="json").status_code == 200
    assert client.post("/api/v1/auth/mobile/demo", {}, format="json").status_code == 200
    third = client.post("/api/v1/auth/mobile/demo", {}, format="json")
    assert third.status_code == 429


@override_settings(ACCOUNT_DELETION_POLICY_VERSION="approved-test-matrix")
def test_demo_account_self_deletion_and_regular_account_protection() -> None:
    _seed_demo_catalog()
    client = APIClient()
    res = client.post("/api/v1/auth/mobile/demo", {"preferred_language": "en"}, format="json")
    assert res.status_code == 200
    body = res.json()
    demo_id = body["user"]["id"]
    token = body["access_token"]
    restore_token = body["demo_restore_token"]

    authed = APIClient()
    authed.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")

    # Missing explicit confirmation is rejected.
    missing = authed.post("/api/v1/account/deletion", {}, format="json")
    assert missing.status_code == 400

    # Explicit confirmation revokes access immediately and queues the existing erasure workflow.
    deleted = authed.post(
        "/api/v1/account/deletion",
        {"confirm_demo_deletion": True},
        format="json",
    )
    assert deleted.status_code == 200
    assert deleted.json()["demo_access_revoked"] is True
    assert deleted.json()["status"] == "confirmed"

    demo_user = User.objects.get(pk=demo_id)
    assert demo_user.status == User.Status.SUSPENDED
    deletion_request = demo_user.deletion_requests.get()
    assert deletion_request.completed_at is None
    assert deletion_request.processing_started_at is None
    assert demo_user.is_active is False
    assert demo_user.demo_restore_token_hash == ""

    # Revoked bearer token is rejected.
    assert authed.get("/api/v1/auth/session").status_code == 401

    # Old restore token no longer restores the deleted demo account; creates a fresh one.
    fresh = client.post(
        "/api/v1/auth/mobile/demo",
        {"preferred_language": "en", "restore_token": restore_token},
        format="json",
    )
    assert fresh.status_code == 200
    assert fresh.json()["restored"] is False
    assert fresh.json()["user"]["id"] != demo_id

    # Regular accounts cannot bypass password verification using confirm_demo_deletion.
    regular = create_user(email="regular.delete@lockin.local", with_trial=True)
    reg_client = APIClient()
    reg_client.force_authenticate(user=regular)
    reg_attempt = reg_client.post(
        "/api/v1/account/deletion",
        {"confirm_demo_deletion": True},
        format="json",
    )
    assert reg_attempt.status_code == 400
    regular.refresh_from_db()
    assert regular.is_active is True
    assert regular.status == User.Status.ACTIVE
    # The confirmed request is eligible for the existing operator-reviewed erasure.
    own = FocusSessionNote.objects.create(
        session=FocusSession.objects.create(user=demo_user), body="Demo note"
    )
    theirs = FocusSessionNote.objects.create(
        session=FocusSession.objects.create(user=regular), body="Real student note"
    )
    admin = create_admin(email="demo-erasure-operator@lockin.local")
    begin_deletion(
        request_id=deletion_request.id,
        actor=admin,
        retention_reason="Synthetic test: retain required security evidence.",
        retained_until=timezone.now() + timedelta(days=1),
    )
    completed = erase_personal_data(request_id=deletion_request.id, actor=admin)
    assert completed.status == "completed"
    demo_user.refresh_from_db()
    assert demo_user.status == User.Status.DELETED
    assert demo_user.email.endswith("@deleted.invalid")
    assert not FocusSessionNote.objects.filter(id=own.id).exists()
    assert FocusSessionNote.objects.filter(id=theirs.id).exists()
