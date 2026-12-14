from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest
from django.core.files.base import ContentFile
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.administration.catalog import Capability
from apps.administration.models import OperationalRole, OperationalRoleAssignment
from apps.audit.models import AuditRecord
from apps.content.models import (
    CatalogDocument,
    CatalogSubject,
    LearningObject,
    LearningObjectAsset,
    LearningObjectVersion,
    PracticeSet,
    PracticeSlide,
)
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.entitlements.free_access_policy import (
    can_access_sheet,
    check_free_written_ai_budget,
    resolve_free_sheet_ids_for_subjects,
)
from apps.entitlements.models import (
    EntitlementDefinition,
    EntitlementGrant,
    FreeAccessConfig,
    FreeAccessEvent,
    SubjectFreeAccessPolicy,
)
from apps.files.models import ManagedFile
from apps.product_catalog.models import Plan, PlanVersion, Product
from apps.questions.models import Question, QuestionOption, QuestionVersion, WrittenQuestion
from apps.subscriptions.models import Subscription, SubscriptionAccount
from apps.subscriptions.services import create_trial_for_user

pytestmark = pytest.mark.django_db


def _make_user(email: str, cohort: StudentCohort | None = None) -> User:
    user = User.objects.create_user(
        email=email,
        password="StrongPassword123!",
        full_name="Test Student",
        status=User.Status.ACTIVE,
        email_verified_at=timezone.now(),
        cohort=cohort,
    )
    return user


def _client(user: User) -> APIClient:
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def _make_pdf_file(owner: User, name: str = "sheet.pdf") -> ManagedFile:
    mf = ManagedFile.objects.create(
        owner=owner,
        kind=ManagedFile.Kind.PDF,
        original_name=name,
        content_type="application/pdf",
        size_bytes=32,
        checksum_sha256=uuid4().hex + uuid4().hex,
        pdf_page_count=4,
        validation_status=ManagedFile.ValidationStatus.READY,
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    mf.blob.save(name, ContentFile(b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n"), save=True)
    return mf


def _setup_subject_with_sheets(
    owner: User,
    program_code: str = "dentistry-tripoli",
    cohort_code: str = "year-1",
    subject_slug: str = "anatomy",
    sheet_count: int = 2,
) -> tuple[
    StudentCohort, CatalogSubject, list[tuple[LearningObject, CatalogDocument, ManagedFile]]
]:
    program, _ = AcademicProgram.objects.get_or_create(
        code=program_code,
        defaults={"name_en": program_code.title(), "name_ar": program_code, "position": 1},
    )
    cohort, _ = StudentCohort.objects.get_or_create(
        program=program,
        code=cohort_code,
        defaults={"name_en": cohort_code.title(), "name_ar": cohort_code, "position": 1},
    )
    node = EducationNode.objects.create(
        title=f"{subject_slug}-node-{uuid4().hex[:6]}",
        slug=f"{subject_slug}-node-{uuid4().hex[:6]}",
        kind=EducationNode.Kind.SUBJECT,
        path=f"/{program_code}/{cohort_code}/{subject_slug}-{uuid4().hex[:6]}/",
        is_discoverable=True,
    )
    cohort.content_nodes.add(node)
    subject = CatalogSubject.objects.create(
        cohort=cohort,
        source_node=node,
        title=f"{subject_slug.title()} Subject",
        slug=f"{subject_slug}-{uuid4().hex[:6]}",
        material_slug=f"{subject_slug}-{uuid4().hex[:6]}",
        position=1,
        is_active=True,
    )
    sheets = []
    for idx in range(sheet_count):
        mf = _make_pdf_file(owner, f"{subject_slug}-{idx + 1}.pdf")
        lo = LearningObject.objects.create(
            owner=owner,
            workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
            position=idx,
            published_at=timezone.now(),
        )
        ver = LearningObjectVersion.objects.create(
            learning_object=lo,
            version_number=1,
            academic_node=node,
            content_type=LearningObjectVersion.ContentType.PDF,
            title=f"Sheet {idx + 1}",
            allow_download=True,
            page_count=4,
            created_by=owner,
        )
        LearningObjectAsset.objects.create(
            version=ver,
            managed_file=mf,
            role=LearningObjectAsset.Role.PRIMARY,
            position=0,
        )
        lo.current_version = ver
        lo.published_version = ver
        lo.save(update_fields=("current_version", "published_version"))
        doc = CatalogDocument.objects.create(
            material_slug=subject.material_slug,
            sheet_slug=f"sheet-{idx + 1}",
            version=ver,
            edition="university",
            managed_file=mf,
            is_active=True,
        )
        sheets.append((lo, doc, mf))
    return cohort, subject, sheets


def _add_question(owner: User, lo: LearningObject, source_kind: str = "ai-sheet") -> Question:
    q = Question.objects.create(
        owner=owner,
        workflow_status=Question.WorkflowStatus.PUBLISHED,
        published_at=timezone.now(),
    )
    qv = QuestionVersion.objects.create(
        question=q,
        version_number=1,
        academic_node=lo.published_version.academic_node,
        question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
        prompt=f"Question for {lo.published_version.title} ({source_kind})",
        source_kind=source_kind,
        source_learning_object=lo,
        metadata={"source": source_kind},
        created_by=owner,
    )
    QuestionOption.objects.create(version=qv, position=0, text="Correct", is_correct=True)
    QuestionOption.objects.create(version=qv, position=1, text="Wrong", is_correct=False)
    q.current_version = qv
    q.published_version = qv
    q.save(update_fields=("current_version", "published_version"))
    return q


def test_new_trial_creation_is_permanently_blocked_even_when_flag_disabled() -> None:
    admin = _make_user("admin-trial-block@example.test")
    with (
        override_settings(FREE_ACCESS_V1_ENABLED=False, FREE_TRIAL_CREATION_ENABLED=False),
        pytest.raises(ValueError, match="no longer available"),
    ):
        create_trial_for_user(user=admin)
    assert Subscription.objects.filter(account__primary_user=admin).count() == 0


def test_free_user_opens_first_sheet_and_is_blocked_on_second_sheet_and_downloads() -> None:
    owner = _make_user("owner-fa@example.test")
    cohort, subject, sheets = _setup_subject_with_sheets(owner, sheet_count=2)
    sheet1, doc1, mf1 = sheets[0]
    sheet2, doc2, mf2 = sheets[1]
    q1 = _add_question(owner, sheet1, source_kind="ai-sheet")
    q1_exam = _add_question(owner, sheet1, source_kind="exam")
    q2 = _add_question(owner, sheet2, source_kind="ai-sheet")
    q2_exam = _add_question(owner, sheet2, source_kind="exam")

    student = _make_user("free-student@example.test", cohort=cohort)
    client = _client(student)

    # 1. Current subscription reports Free Access 1.0 enabled & free tier, NO trial created.
    sub_resp = client.get("/api/v1/subscriptions/current")
    assert sub_resp.status_code == 200
    assert sub_resp.data["subscription"] is None
    assert sub_resp.data["free_access_v1_enabled"] is True
    assert sub_resp.data["access_tier"] == "free"

    # 2. Materials directory stamps sheet 1 as free, sheet 2 as locked (zero N+1).
    mat_resp = client.get("/api/v1/catalog/materials")
    assert mat_resp.status_code == 200
    mat_sheets = mat_resp.data["results"][0]["sheets"]
    assert mat_sheets[0]["is_free"] is True
    assert mat_sheets[0]["is_locked"] is False
    assert mat_sheets[0]["access_status"] == "free"
    assert mat_sheets[1]["is_free"] is False
    assert mat_sheets[1]["is_locked"] is True
    assert mat_sheets[1]["access_status"] == "locked"

    # 3. Free user resolves sheet 1 (export disabled) & views PDF, but CANNOT download PDF.
    resolve1 = client.get(f"/api/v1/catalog/documents/{subject.material_slug}/{doc1.sheet_slug}")
    assert resolve1.status_code == 200
    assert resolve1.data["document"]["allow_export"] is False
    assert resolve1.data["document"]["is_free_preview"] is True

    view_pdf1 = client.get(f"/api/v1/files/{mf1.id}/view")
    assert view_pdf1.status_code == 200
    dl_pdf1 = client.get(f"/api/v1/files/{mf1.id}/download")
    assert dl_pdf1.status_code == 403

    # 4. Direct API bypass attempts on sheet 2 (resolve, workspace, PDF, questions) -> 403.
    assert (
        client.get(
            f"/api/v1/catalog/documents/{subject.material_slug}/{doc2.sheet_slug}"
        ).status_code
        == 403
    )
    assert client.get(f"/api/v1/catalog/documents/{doc2.id}/workspace").status_code == 403
    assert client.get(f"/api/v1/files/{mf2.id}/view").status_code == 403
    assert client.get(f"/api/v1/catalog/sheets/{sheet2.id}/questions").status_code == 403
    assert (
        client.get(f"/api/v1/catalog/sheets/{sheet2.id}/questions?source=exam").status_code == 403
    )

    # 5. Free user CAN access sheet 1 normal questions & sheet 1 past-years questions!
    q1_resp = client.get(f"/api/v1/catalog/sheets/{sheet1.id}/questions?source=ai-sheet")
    assert q1_resp.status_code == 200
    assert q1_resp.data["count"] == 1
    assert q1_resp.data["results"][0]["id"] == str(q1.id)

    q1_exam_resp = client.get(f"/api/v1/catalog/sheets/{sheet1.id}/questions?source=exam")
    assert q1_exam_resp.status_code == 200
    assert q1_exam_resp.data["count"] == 1
    assert q1_exam_resp.data["results"][0]["id"] == str(q1_exam.id)

    # 6. Paid-only routes (assistance/translation) stay strictly 403 even on free sheet 1!
    assert client.get(f"/api/v1/catalog/documents/{doc1.id}/assistance").status_code == 403
    assert client.get(f"/api/v1/catalog/documents/{doc1.id}/translation").status_code == 403

    # 7. FreeAccessEvent recorded study_session & locked_attempt (deduplicated).
    assert (
        FreeAccessEvent.objects.filter(
            user=student, event_type=FreeAccessEvent.EventType.STUDY_SESSION
        ).count()
        == 1
    )
    assert FreeAccessEvent.objects.filter(
        user=student, event_type=FreeAccessEvent.EventType.LOCKED_ATTEMPT
    ).exists()

    # Keep unused variable referenced cleanly
    assert q2.id != q2_exam.id


def test_reordering_and_unpublishing_recalculates_automatic_free_sheet() -> None:
    owner = _make_user("owner-reorder@example.test")
    cohort, subject, sheets = _setup_subject_with_sheets(owner, sheet_count=2)
    sheet1, _, _ = sheets[0]
    sheet2, _, _ = sheets[1]

    assert resolve_free_sheet_ids_for_subjects([subject])[subject.id] == {sheet1.id}

    # Swap positions: sheet2 becomes position 0, sheet1 becomes position 1.
    sheet2.position = 0
    sheet1.position = 1
    sheet2.save(update_fields=("position",))
    sheet1.save(update_fields=("position",))
    assert resolve_free_sheet_ids_for_subjects([subject])[subject.id] == {sheet2.id}

    # Unpublish sheet2 -> automatically falls back to sheet1.
    sheet2.published_version = None
    sheet2.save(update_fields=("published_version",))
    assert resolve_free_sheet_ids_for_subjects([subject])[subject.id] == {sheet1.id}


@override_settings(COHORT_CONTENT_ENFORCEMENT=True)
def test_academic_scope_isolation_blocks_other_university_free_sheet() -> None:
    owner = _make_user("owner-scope@example.test")
    _, subject_a, sheets_a = _setup_subject_with_sheets(
        owner,
        program_code="dentistry-tripoli",
        cohort_code="year-1",
        subject_slug="anat-a",
        sheet_count=1,
    )
    cohort_b, _, _ = _setup_subject_with_sheets(
        owner,
        program_code="medicine-benghazi",
        cohort_code="year-2",
        subject_slug="anat-b",
        sheet_count=1,
    )
    student_b = _make_user("student-b@example.test", cohort=cohort_b)
    sheet_a1, doc_a1, _ = sheets_a[0]
    decision = can_access_sheet(user=student_b, learning_object=sheet_a1, action="view")
    assert decision.allowed is False
    assert decision.reason == "academic_scope_denied"
    assert (
        _client(student_b)
        .get(f"/api/v1/catalog/documents/{subject_a.material_slug}/{doc_a1.sheet_slug}")
        .status_code
        == 403
    )


def test_legacy_active_trial_and_paid_subscriber_and_expiry_fallback() -> None:
    owner = _make_user("owner-sub@example.test")
    cohort, subject, sheets = _setup_subject_with_sheets(owner, sheet_count=2)
    sheet1, doc1, _ = sheets[0]
    sheet2, doc2, _ = sheets[1]

    student = _make_user("sub-student@example.test", cohort=cohort)
    product, _ = Product.objects.get_or_create(code="lockin", defaults={"title": "Lock-in"})
    plan, _ = Plan.objects.get_or_create(
        code="lockin_monthly", defaults={"product": product, "status": "active"}
    )
    pv, _ = PlanVersion.objects.get_or_create(
        plan=plan, version=99, defaults={"title": "Monthly", "trial_days": 7}
    )
    account = SubscriptionAccount.objects.create(primary_user=student)
    now = timezone.now()
    sub = Subscription.objects.create(
        account=account,
        plan_version=pv,
        status=Subscription.Status.TRIALING,
        started_at=now - timedelta(days=1),
        trial_started_at=now - timedelta(days=1),
        trial_ends_at=now + timedelta(days=3),
        current_period_started_at=now - timedelta(days=1),
        current_period_ends_at=now + timedelta(days=3),
    )
    for code in ("content.premium", "focus.workspace"):
        defn, _ = EntitlementDefinition.objects.get_or_create(code=code, defaults={"title": code})
        EntitlementGrant.objects.create(
            user=student,
            entitlement=defn,
            source_type=EntitlementGrant.SourceType.SUBSCRIPTION,
            source_id=sub.id,
            status=EntitlementGrant.Status.ACTIVE,
            starts_at=now - timedelta(days=1),
            ends_at=now + timedelta(days=3),
        )

    client = _client(student)
    # Active legacy trial can still open sheet 2!
    assert (
        client.get(
            f"/api/v1/catalog/documents/{subject.material_slug}/{doc2.sheet_slug}"
        ).status_code
        == 200
    )

    # Once legacy trial expires, user falls back to Free Access: sheet 1 open, sheet 2 locked!
    sub.status = Subscription.Status.EXPIRED
    sub.trial_ends_at = now - timedelta(hours=1)
    sub.save(update_fields=("status", "trial_ends_at"))
    assert (
        client.get(
            f"/api/v1/catalog/documents/{subject.material_slug}/{doc1.sheet_slug}"
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/catalog/documents/{subject.material_slug}/{doc2.sheet_slug}"
        ).status_code
        == 403
    )


def test_written_questions_free_access_and_ai_budget_limits() -> None:
    owner = _make_user("owner-written@example.test")
    cohort, subject, sheets = _setup_subject_with_sheets(owner, sheet_count=2)
    sheet1, _, _ = sheets[0]
    sheet2, _, _ = sheets[1]

    wq_free = WrittenQuestion.objects.create(
        subject=subject,
        source_learning_object=sheet1,
        prompt="Explain free concept",
        kind=WrittenQuestion.Kind.EXPLAIN,
        response_slots=1,
        reference_answer="Free concept explanation",
        rubric=[{"concept": "Free concept", "phrases": ["free concept"], "weight": 100}],
        is_published=True,
        created_by=owner,
    )
    wq_locked = WrittenQuestion.objects.create(
        subject=subject,
        source_learning_object=sheet2,
        prompt="Explain paid concept",
        kind=WrittenQuestion.Kind.EXPLAIN,
        response_slots=1,
        reference_answer="Paid concept explanation",
        rubric=[{"concept": "Paid concept", "phrases": ["paid concept"], "weight": 100}],
        is_published=True,
        created_by=owner,
    )

    student = _make_user("written-student@example.test", cohort=cohort)
    client = _client(student)

    # Free written question allowed; locked written question -> 403.
    resp_free = client.post(
        f"/api/v1/written-questions/{wq_free.id}/answer",
        {"answer": "Free concept", "allow_ai": False},
        format="json",
    )
    assert resp_free.status_code in (200, 201)
    resp_locked = client.post(
        f"/api/v1/written-questions/{wq_locked.id}/answer",
        {"answer": "Paid concept", "allow_ai": False},
        format="json",
    )
    assert resp_locked.status_code == 403

    # AI budget cap check
    FreeAccessConfig.objects.update_or_create(
        id=1,
        defaults={
            "written_ai_enabled": True,
            "written_ai_per_user_daily_limit": 1,
            "written_ai_global_daily_limit": 10,
            "written_ai_cost_millicents_per_call": 200,
        },
    )
    ok, reason, cost = check_free_written_ai_budget(student)
    assert ok is True and reason == "allowed" and cost == 200
    FreeAccessEvent.objects.create(
        event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
        user=student,
        cost_millicents=200,
    )
    ok2, reason2, _ = check_free_written_ai_budget(student)
    assert ok2 is False and reason2 == "free_written_ai_user_limit"


def test_admin_free_access_management_permissions_warning_audit_and_analytics() -> None:
    from apps.administration.models import OperationalCapability

    owner = _make_user("owner-admin-fa@example.test")
    cohort, subject, sheets = _setup_subject_with_sheets(owner, sheet_count=2)
    sheet1, _, _ = sheets[0]
    sheet2, _, _ = sheets[1]

    ordinary = _make_user("ordinary-student@example.test", cohort=cohort)
    assert _client(ordinary).get("/api/v1/operations/admin/free-access/subjects").status_code == 403

    operator = _make_user("operator-fa@example.test")
    role, _ = OperationalRole.objects.get_or_create(
        code="free_access_ops",
        defaults={"name": "Free Access Ops"},
    )
    for cap_code in (
        Capability.SUBSCRIPTIONS_VIEW,
        Capability.SUBSCRIPTIONS_MANAGE,
        Capability.ANALYTICS_VIEW,
    ):
        cap, _ = OperationalCapability.objects.get_or_create(
            code=cap_code, defaults={"name": cap_code, "description": cap_code}
        )
        role.capabilities.add(cap)
    OperationalRoleAssignment.objects.create(user=operator, role=role)
    op_client = _client(operator)

    # List subjects
    list_resp = op_client.get("/api/v1/operations/admin/free-access/subjects")
    assert list_resp.status_code == 200
    assert list_resp.data["count"] >= 1

    # Switch to Manual sheet2 without confirm -> warns about losing sheet1!
    warn_resp = op_client.put(
        f"/api/v1/operations/admin/free-access/subjects/{subject.id}",
        {"mode": "manual", "enabled": True, "sheet_ids": [str(sheet2.id)], "confirm": False},
        format="json",
    )
    assert warn_resp.status_code == 200
    assert warn_resp.data["requires_confirmation"] is True
    assert warn_resp.data["lost_free_sheets"][0]["id"] == str(sheet1.id)

    # Confirm save -> updates policy & writes AuditRecord!
    save_resp = op_client.put(
        f"/api/v1/operations/admin/free-access/subjects/{subject.id}",
        {
            "mode": "manual",
            "enabled": True,
            "sheet_ids": [str(sheet2.id)],
            "confirm": True,
            "reason": "Promote sheet 2",
        },
        format="json",
    )
    assert save_resp.status_code == 200
    assert SubjectFreeAccessPolicy.objects.get(subject=subject).mode == "manual"
    assert resolve_free_sheet_ids_for_subjects([subject])[subject.id] == {sheet2.id}
    assert AuditRecord.objects.filter(
        domain="free_access", action="administration.free_access.policy_updated"
    ).exists()

    # Analytics & Audit endpoints return real data (zero mock).
    analytics_resp = op_client.get("/api/v1/operations/admin/free-access/analytics")
    assert analytics_resp.status_code == 200
    assert "free_users_count" in analytics_resp.data
    assert "conversion_rate_percent" in analytics_resp.data
    assert "written_ai_cost_usd" in analytics_resp.data

    audit_resp = op_client.get("/api/v1/operations/admin/free-access/audit")
    assert audit_resp.status_code == 200
    assert len(audit_resp.data["results"]) >= 1

    # Cross-subject sheet & past-exam rule rejection
    _, other_subject, other_sheets = _setup_subject_with_sheets(
        owner, subject_slug="biochem", sheet_count=1
    )
    other_sheet = other_sheets[0][0]
    bad_sheet = op_client.put(
        f"/api/v1/operations/admin/free-access/subjects/{subject.id}",
        {"mode": "manual", "enabled": True, "sheet_ids": [str(other_sheet.id)], "confirm": True},
        format="json",
    )
    assert bad_sheet.status_code == 400
    bad_past = op_client.put(
        f"/api/v1/operations/admin/free-access/subjects/{subject.id}",
        {
            "mode": "automatic",
            "enabled": True,
            "confirm": True,
            "past_exam_rules": [{"learning_object_id": str(other_sheet.id)}],
        },
        format="json",
    )
    assert bad_past.status_code == 400
    assert other_subject.id != subject.id


def test_mid_session_revocation_and_rollback_safety() -> None:
    owner = _make_user("owner-revoke@example.test")
    cohort, subject, sheets = _setup_subject_with_sheets(owner, sheet_count=2)
    sheet1, doc1, mf1 = sheets[0]
    student = _make_user("revoke-student@example.test", cohort=cohort)
    client = _client(student)

    # Active free session works on sheet 1.
    assert (
        client.get(
            f"/api/v1/catalog/documents/{subject.material_slug}/{doc1.sheet_slug}"
        ).status_code
        == 200
    )
    assert client.get(f"/api/v1/files/{mf1.id}/view").status_code == 200

    # Admin disables Free Access mid-session -> immediate 403!
    SubjectFreeAccessPolicy.objects.update_or_create(
        subject=subject, defaults={"enabled": False, "mode": "automatic"}
    )
    assert (
        client.get(
            f"/api/v1/catalog/documents/{subject.material_slug}/{doc1.sheet_slug}"
        ).status_code
        == 403
    )
    assert client.get(f"/api/v1/files/{mf1.id}/view").status_code == 403

    # Re-enable, then test rollback (FREE_ACCESS_V1_ENABLED=False): no trials created!
    SubjectFreeAccessPolicy.objects.filter(subject=subject).update(enabled=True)
    with override_settings(FREE_ACCESS_V1_ENABLED=False, FREE_TRIAL_CREATION_ENABLED=False):
        assert (
            client.get(
                f"/api/v1/catalog/documents/{subject.material_slug}/{doc1.sheet_slug}"
            ).status_code
            == 403
        )
        assert Subscription.objects.filter(account__primary_user=student).count() == 0
        assert sheet1.id is not None


def test_batch_free_sheet_resolution_avoids_n_plus_1_queries(django_assert_max_num_queries) -> None:
    owner = _make_user("owner-n1@example.test")
    subjects = []
    for idx in range(5):
        _, subj, _ = _setup_subject_with_sheets(owner, subject_slug=f"subj-{idx}", sheet_count=3)
        subjects.append(subj)
    # 5 subjects x 3 sheets = 15 sheets resolved in <= 3 SQL queries (constant O(1)).
    with django_assert_max_num_queries(3):
        resolved = resolve_free_sheet_ids_for_subjects(subjects)
    assert len(resolved) == 5
    assert all(len(ids) == 1 for ids in resolved.values())


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_concurrent_written_ai_budget_reservation_prevents_overrun() -> None:
    from concurrent.futures import ThreadPoolExecutor

    from django.db import connections

    from apps.entitlements.free_access_policy import reserve_free_written_ai_call

    FreeAccessConfig.objects.update_or_create(
        id=1,
        defaults={
            "written_ai_enabled": True,
            "written_ai_per_user_daily_limit": 2,
            "written_ai_global_daily_limit": 3,
            "written_ai_cost_millicents_per_call": 150,
        },
    )
    users = [_make_user(f"race-user-{i}@example.test") for i in range(4)]

    def _attempt(idx: int) -> bool:
        connections.close_all()
        try:
            ok, _, _ = reserve_free_written_ai_call(
                user=users[idx % len(users)],
                dedupe_key=f"race-attempt-{idx}",
            )
            return ok
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=8) as pool:
        outcomes = list(pool.map(_attempt, range(8)))
    connections.close_all()

    assert sum(1 for ok in outcomes if ok) == 3
    assert (
        FreeAccessEvent.objects.filter(
            event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED
        ).count()
        == 3
    )
    winning_idx = next(i for i, ok in enumerate(outcomes) if ok)
    # Duplicate dedupe_key must never double-count (enforced by Partial Unique Index).
    dup_ok, dup_reason, _ = reserve_free_written_ai_call(
        user=users[winning_idx % len(users)], dedupe_key=f"race-attempt-{winning_idx}"
    )
    assert dup_ok is False
    assert dup_reason == "duplicate_request"


@override_settings(FREE_ACCESS_V1_ENABLED=True, COHORT_CONTENT_ENFORCEMENT=True)
def test_practice_image_free_access_uses_managed_file_relation() -> None:
    owner = _make_user("practice-image-owner@example.test")
    cohort, subject, _ = _setup_subject_with_sheets(owner)
    student = _make_user("practice-image-student@example.test", cohort=cohort)
    image = ManagedFile.objects.create(
        owner=owner,
        kind=ManagedFile.Kind.PRACTICE_IMAGE,
        original_name="practice.png",
        content_type="image/png",
        size_bytes=4,
        checksum_sha256=uuid4().hex + uuid4().hex,
        validation_status=ManagedFile.ValidationStatus.READY,
        scan_status=ManagedFile.ScanStatus.CLEAN,
    )
    image.blob.save("practice.png", ContentFile(b"test"), save=True)
    practice = PracticeSet.objects.create(
        subject=subject, title="Practice images", is_published=True, created_by=owner
    )
    PracticeSlide.objects.create(practice_set=practice, managed_file=image, answer="Test")
    client = _client(student)
    response = client.get(f"/api/v1/files/{image.id}/view")
    assert response.status_code == 200
    assert b"".join(response.streaming_content) == b"test"
    assert client.get(f"/api/v1/files/{image.id}/download").status_code == 404
    practice.is_published = False
    practice.save(update_fields=("is_published",))
    assert client.get(f"/api/v1/files/{image.id}/view").status_code == 404
