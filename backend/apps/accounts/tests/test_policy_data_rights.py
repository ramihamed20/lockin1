from datetime import timedelta
from io import StringIO

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.deletion_processing import begin_deletion, erase_personal_data
from apps.accounts.models import User
from apps.accounts.services import confirm_account_deletion, request_account_deletion
from apps.accounts.tests.helpers import create_user
from apps.audit.models import AuditRecord
from apps.audit.services import record_audit
from apps.content.models import LearningObject
from apps.entitlements.services import entitlement_decision
from apps.focus.models import FocusSession, FocusSessionNote
from apps.subscriptions.models import SubscriptionAccount

pytestmark = pytest.mark.django_db


def test_candidate_cannot_be_accepted_and_pending_users_keep_data_rights():
    earlier = timezone.now() - timedelta(days=30)
    user = create_user(
        email="policy-candidate@example.com",
        policy_version="2025.01",
        policy_accepted_at=earlier,
    )
    historical = record_audit(
        actor=user,
        action="account.policies.accepted",
        domain="accounts",
        target_type="accounts.user",
        target_id=str(user.id),
        reason="Historical service policy acceptance.",
        source="accounts.self_service",
        new_state={"version": "2025.01", "accepted_at": earlier.isoformat()},
    )
    client = APIClient()
    client.force_authenticate(user)
    endpoint = "/api/v1/account/policies"
    approved_version = client.get("/api/v1/policies").json()["version"]
    assert approved_version == "2026.10"

    rejected = client.post(endpoint, {"version": "2026.12", "accept_policies": True})
    assert rejected.status_code == 400
    assert client.get("/api/v1/account/data-export").status_code == 200
    assert client.get("/api/v1/account/deletion").status_code == 200
    records = AuditRecord.objects.filter(actor=user, action="account.policies.accepted")
    assert list(records) == [historical]
    user.refresh_from_db()
    assert user.policy_version == "2025.01"
    assert user.policy_accepted_at == earlier

    payload = {"version": approved_version, "accept_policies": True}
    assert client.post(endpoint, {**payload, "accept_external_ai": True}).status_code == 400
    assert client.post(endpoint, payload).status_code == 200
    user.refresh_from_db()
    timestamp = user.policy_accepted_at
    assert timestamp is not None
    assert client.post(endpoint, payload).status_code == 200
    user.refresh_from_db()
    assert user.policy_version == approved_version
    assert user.policy_accepted_at == timestamp
    record = records.exclude(pk=historical.pk).get()
    assert record.new_state == {"version": approved_version, "accepted_at": timestamp.isoformat()}
    historical.refresh_from_db()
    assert historical.new_state == {"version": "2025.01", "accepted_at": earlier.isoformat()}


def _request(user):
    request, token = request_account_deletion(user=user)
    confirm_account_deletion(raw_token=token.raw_token)
    request.refresh_from_db()
    return request


def _work(user, text="My private study note"):
    session = FocusSession.objects.create(user=user)
    return FocusSessionNote.objects.create(session=session, body=text)


def _begin(request, admin):
    return begin_deletion(
        request_id=request.id,
        actor=admin,
        retention_reason=(
            "Retain only specific financial and security dispute evidence "
            "reviewed for this request."
        ),
        retained_until=timezone.now() + timedelta(days=365),
    )


def test_export_is_owner_scoped_and_excludes_credentials():
    owner = create_user(email="export-owner@example.com")
    other = create_user(email="export-other@example.com")
    _work(owner, "Owner private work")
    _work(other, "Other private work")
    client = APIClient()
    client.force_authenticate(owner)
    response = client.get("/api/v1/account/data-export")
    assert response.status_code == 200
    body = str(response.json())
    assert "Owner private work" in body
    assert "Other private work" not in body
    assert owner.password not in body
    assert "token_digest" not in body


def test_expired_subscription_keeps_work_and_data_export_access():
    user = create_user(email="expired-rights@example.com", with_trial=True)
    note = _work(user)
    sub = user.subscription_accounts.get().subscriptions.get()
    sub.status = "expired"
    sub.save(update_fields=("status",))
    assert not entitlement_decision(user=user, entitlement_code="focus.workspace").allowed
    assert FocusSessionNote.objects.filter(id=note.id).exists()
    client = APIClient()
    client.force_authenticate(user)
    assert client.get("/api/v1/account/data-export").status_code == 200


def test_confirming_deletion_is_not_completion_and_requires_retention_approval():
    user = create_user(email="gate-rights@example.com")
    note = _work(user)
    request = _request(user)
    admin = create_user(email="gate-admin@example.com", is_superuser=True)
    assert request.completed_at is None
    with pytest.raises(ValueError, match="retention matrix"):
        _begin(request, admin)
    assert FocusSessionNote.objects.filter(id=note.id).exists()


def test_reviewed_erasure_removes_private_work_and_identity_but_preserves_financial_reference(
    settings,
):
    settings.ACCOUNT_DELETION_POLICY_VERSION = "approved-test-matrix"
    user = create_user(email="erase-owner@example.com", with_trial=True)
    other = create_user(email="erase-other@example.com")
    own = _work(user)
    theirs = _work(other)
    request = _request(user)
    admin = create_user(email="erase-admin@example.com", is_superuser=True)
    _begin(request, admin)
    completed = erase_personal_data(request_id=request.id, actor=admin)
    user.refresh_from_db()
    assert completed.status == "completed"
    assert not FocusSessionNote.objects.filter(id=own.id).exists()
    assert FocusSessionNote.objects.filter(id=theirs.id).exists()
    assert user.status == User.Status.DELETED
    assert not user.is_active and not user.has_usable_password()
    assert user.full_name == "" and user.username is None
    assert user.email.endswith("@deleted.invalid")
    assert SubscriptionAccount.objects.filter(primary_user=user).exists()
    assert (
        erase_personal_data(request_id=request.id, actor=admin).completed_at
        == completed.completed_at
    )


def test_creator_material_blocks_erasure_until_separately_reviewed(settings):
    settings.ACCOUNT_DELETION_POLICY_VERSION = "approved-test-matrix"
    user = create_user(email="creator-rights@example.com")
    LearningObject.objects.create(owner=user)
    request = _request(user)
    admin = create_user(email="creator-admin@example.com", is_superuser=True)
    with pytest.raises(ValueError, match="shared or published"):
        _begin(request, admin)
    user.refresh_from_db()
    assert user.status == "active"


def test_signed_journal_replays_erasure_after_backup_restore(settings, tmp_path):
    settings.ACCOUNT_DELETION_POLICY_VERSION = "approved-test-matrix"
    user = create_user(email="restore-rights@example.com")
    request = _request(user)
    admin = create_user(email="restore-admin@example.com", is_superuser=True)
    _begin(request, admin)
    erase_personal_data(request_id=request.id, actor=admin)
    output = StringIO()
    call_command("account_deletion_manifest", stdout=output)
    path = tmp_path / "deletions.signed"
    path.write_text(output.getvalue())
    # Simulate a restored identity and an older saved note.
    User.objects.filter(id=user.id).update(
        email="restored@example.com", full_name="Restored identity", status="active", is_active=True
    )
    note = _work(user, "Resurrected backup note")
    call_command(
        "account_deletion_manifest",
        replay=str(path),
        apply=True,
        actor=str(admin.id),
        stdout=StringIO(),
    )
    assert not FocusSessionNote.objects.filter(id=note.id).exists()
    user.refresh_from_db()
    assert user.status == "deleted"


def test_tampered_restore_journal_is_rejected(tmp_path):
    path = tmp_path / "bad.signed"
    path.write_text("forged-deletion-list")
    with pytest.raises(CommandError):
        call_command("account_deletion_manifest", replay=str(path), stdout=StringIO())


def test_shared_cascade_cannot_erase_another_students_participation(settings):
    from apps.focus.models import FocusSessionParticipant

    settings.ACCOUNT_DELETION_POLICY_VERSION = "approved-test-matrix"
    user = create_user(email="shared-owner@example.com")
    other = create_user(email="shared-participant@example.com")
    note = _work(user)
    participation = FocusSessionParticipant.objects.create(session=note.session, user=other)
    request = _request(user)
    admin = create_user(email="shared-admin@example.com", is_superuser=True)
    _begin(request, admin)
    with pytest.raises(ValueError, match="shared data"):
        erase_personal_data(request_id=request.id, actor=admin)
    assert FocusSessionParticipant.objects.filter(id=participation.id).exists()
    assert FocusSessionNote.objects.filter(id=note.id).exists()
    request.refresh_from_db()
    assert request.status == "processing"


def test_personal_export_never_discloses_an_active_assessment_answer_key():
    from django.contrib.auth.models import Group

    from apps.accounts.roles import MANAGED_ROLES
    from apps.assessments.attempt_services import start_attempt
    from apps.assessments.tests.test_attempts import _assessment_fixture

    for role in MANAGED_ROLES:
        Group.objects.get_or_create(name=role.value)
    _, student, _, _, quiz = _assessment_fixture()
    from uuid import uuid4

    attempt = start_attempt(user=student, quiz_id=quiz.id, idempotency_key=uuid4()).attempt
    assert attempt.questions.first().correct_option_ids
    client = APIClient()
    client.force_authenticate(student)
    response = client.get("/api/v1/account/data-export")
    assert response.status_code == 200
    question = response.json()["study_data"]["assessments.AttemptQuestion"][0]
    assert "correct_option_ids" not in question
    assert "explanation" not in question
    assert "option_snapshot" not in question


def test_sec03_deletion_policy_rejects_placeholder_and_pending_values(settings):
    user = create_user(email="sec03-user@example.com")
    admin = create_user(email="sec03-admin@example.com", is_superuser=True)
    request = _request(user)
    for bad_policy in ("", "   ", "PENDING", "pending", "DRAFT", "draft-v1", "TBD", "none", "v1"):
        settings.ACCOUNT_DELETION_POLICY_VERSION = bad_policy
        with pytest.raises(ValueError, match="retention matrix"):
            _begin(request, admin)


def test_sec02_all_user_linked_models_are_explicitly_classified_in_registry():
    from django.apps import apps

    from apps.accounts.personal_data import (
        EXPLICIT_ERASE_PERSONAL_MODELS,
        NON_PERSONAL_USER_MODEL_CLASSIFICATIONS,
        PERSONAL_APPS,
        PERSONAL_MODELS,
    )

    unclassified: list[str] = []
    for model in apps.get_models():
        label = model._meta.label
        has_user_fk = any(
            field.remote_field is not None and field.remote_field.model is User
            for field in model._meta.fields
        )
        has_raw_user_uuid = any(
            field.remote_field is None
            and field.name in {"user_id", "actor_id", "owner_id", "recipient_id", "reporter_id"}
            for field in model._meta.fields
        )
        if not (has_user_fk or has_raw_user_uuid):
            continue
        is_covered = (
            model._meta.app_label in PERSONAL_APPS
            or label in PERSONAL_MODELS
            or label in EXPLICIT_ERASE_PERSONAL_MODELS
            or label in NON_PERSONAL_USER_MODEL_CLASSIFICATIONS
        )
        if not is_covered:
            unclassified.append(label)
    assert unclassified == [], f"Unclassified user-linked models: {unclassified}"


def test_sec02_export_and_erasure_cover_issue_report_rescue_notifications_and_analytics(
    settings,
):
    from uuid import uuid4

    from django.contrib.auth.models import Group

    from apps.accounts.models import Friendship
    from apps.accounts.roles import MANAGED_ROLES
    from apps.analytics.models import AnalyticsFact, DailyActiveLearner
    from apps.assessments.attempt_services import (
        create_question_issue_report,
        start_attempt,
        submit_attempt,
    )
    from apps.assessments.models import Attempt, QuestionIssueReport
    from apps.assessments.tests.test_attempts import _assessment_fixture
    from apps.feedback.models import FeedbackSuggestion
    from apps.focus.rescue_models import RescueSession
    from apps.notifications.models import Notification

    settings.ACCOUNT_DELETION_POLICY_VERSION = "v2026.12.01"
    for role in MANAGED_ROLES:
        Group.objects.get_or_create(name=role.value)
    admin, student, _, _, quiz = _assessment_fixture()
    other = create_user(email="sec02-friend@example.com")

    # 1. Assessment attempt + QuestionIssueReport (previously crashed erasure with ProtectedError)
    attempt = start_attempt(user=student, quiz_id=quiz.id, idempotency_key=uuid4()).attempt
    submitted = submit_attempt(user=student, attempt_id=attempt.id, idempotency_key=uuid4())
    aq = attempt.questions.first()
    assert aq is not None
    report = create_question_issue_report(
        user=student,
        result_id=submitted.id,
        attempt_question_id=aq.id,
        category=QuestionIssueReport.Category.TYPO,
        details="Typo in option wording reported by student.",
    )
    # 2. RescueSession (account FK), StudentArtifact (knowledge), Notification, Feedback, Friendship
    from apps.content.models import CatalogDocument
    from apps.content.tests.helpers import published_pdf
    from apps.knowledge.models import StudentArtifact

    pdf_obj = published_pdf(actor=admin, node=quiz.published_version.academic_node, title="Rescue")
    pdf_ver = pdf_obj.published_version
    assert pdf_ver is not None
    pdf_file = pdf_ver.assets.first().managed_file
    doc = CatalogDocument.objects.create(
        material_slug="sec02-rescue-mat",
        sheet_slug="sec02-rescue-sheet",
        version=pdf_ver,
        managed_file=pdf_file,
    )
    rescue = RescueSession.objects.create(
        account=student,
        catalog_document=doc,
        learning_object_version=pdf_ver,
        managed_file=pdf_file,
        edition="university",
        task_type="read",
        page_start=1,
        page_end=2,
        status=RescueSession.Status.PROPOSED,
        device_mutation_id=uuid4(),
    )
    artifact = StudentArtifact.objects.create(
        owner=student,
        document=doc,
        source_version=pdf_ver,
        source_file=pdf_file,
        kind="summary",
        title="My private concept summary",
        page_start=1,
        page_end=1,
        content={"blocks": []},
    )
    notif = Notification.objects.create(
        recipient=student,
        category=Notification.Category.LEARNING,
        template_key="study.reminder",
        title="Private reminder",
        body="Body text",
        deduplication_key=f"sec02-{uuid4()}",
    )
    fb = FeedbackSuggestion.objects.create(user=student, message="Great app suggestion")
    friend = Friendship.objects.create(
        first=min(student, other, key=lambda u: u.id),
        second=max(student, other, key=lambda u: u.id),
        requested_by=student,
    )
    fact = AnalyticsFact.objects.create(
        event_id=uuid4(),
        metric="focus.completed",
        actor_id=student.id,
        source_event="FocusSessionCompleted",
        source_object_id=str(uuid4()),
        occurred_at=timezone.now(),
    )
    dau = DailyActiveLearner.objects.create(
        day=timezone.now().date(),
        user_id=student.id,
        first_event_id=uuid4(),
    )

    # Export includes previously missing personal domains
    client = APIClient()
    client.force_authenticate(student)
    export = client.get("/api/v1/account/data-export")
    assert export.status_code == 200
    study_data = export.json()["study_data"]
    assert "focus.RescueSession" in study_data and len(study_data["focus.RescueSession"]) == 1
    assert "knowledge.StudentArtifact" in study_data
    assert "notifications.Notification" in study_data
    assert "assessments.QuestionIssueReport" in study_data
    assert "accounts.Friendship" in study_data
    assert "feedback.FeedbackSuggestion" in study_data

    # Erasure succeeds cleanly without ProtectedError and scrubs raw analytics UUIDs
    req = _request(student)
    _begin(req, admin)
    completed = erase_personal_data(request_id=req.id, actor=admin)
    assert completed.status == "completed"
    assert not QuestionIssueReport.objects.filter(id=report.id).exists()
    assert not Attempt.objects.filter(id=attempt.id).exists()
    assert not RescueSession.objects.filter(id=rescue.id).exists()
    assert not StudentArtifact.objects.filter(id=artifact.id).exists()
    assert not Notification.objects.filter(id=notif.id).exists()
    assert not Friendship.objects.filter(id=friend.id).exists()
    assert not DailyActiveLearner.objects.filter(id=dau.id).exists()
    fb.refresh_from_db()
    assert fb.user_id is None
    fact.refresh_from_db()
    assert fact.actor_id is None


def test_sec01cde_progress_community_and_moderation_enforce_cohort_isolation(settings):
    from uuid import uuid4

    from apps.community.context import CommunityContextError, resolve_context
    from apps.community.models import LearningContextType
    from apps.content.tests.helpers import published_pdf
    from apps.education.models import AcademicProgram, EducationNode, StudentCohort
    from apps.education.services import create_node, set_node_status
    from apps.education.tests.helpers import create_admin
    from apps.moderation.models import Report
    from apps.moderation.services import ModerationRuleError, create_report
    from apps.questions.tests.helpers import published_question

    settings.COHORT_CONTENT_ENFORCEMENT = True
    admin = create_admin()
    program = AcademicProgram.objects.create(
        code="dentistry-sec01cde", name_en="Dent", name_ar="أسنان", is_active=True
    )
    cohort_a = StudentCohort.objects.create(
        program=program, code="first-year", name_en="Y1", name_ar="أولى", is_active=True
    )
    cohort_b = StudentCohort.objects.create(
        program=program, code="second-year", name_en="Y2", name_ar="ثانية", is_active=True
    )
    inst = create_node(
        actor=admin,
        kind=EducationNode.Kind.INSTITUTION,
        title="UOT",
        slug="uot-cde",
        parent=None,
    )
    subj_a = create_node(
        actor=admin, kind=EducationNode.Kind.SUBJECT, title="SubA", slug="sa-cde", parent=inst
    )
    les_a = create_node(
        actor=admin, kind=EducationNode.Kind.LESSON, title="LesA", slug="la-cde", parent=subj_a
    )
    subj_b = create_node(
        actor=admin, kind=EducationNode.Kind.SUBJECT, title="SubB", slug="sb-cde", parent=inst
    )
    les_b = create_node(
        actor=admin, kind=EducationNode.Kind.LESSON, title="LesB", slug="lb-cde", parent=subj_b
    )
    for node in (inst, subj_a, les_a, subj_b, les_b):
        set_node_status(
            actor=admin,
            node_id=node.id,
            status=EducationNode.Status.PUBLISHED,
            expected_revision=node.revision,
        )
    cohort_a.content_nodes.add(subj_a)
    cohort_b.content_nodes.add(subj_b)
    pdf_a = published_pdf(actor=admin, node=les_a, title="Cohort A Secret PDF")
    pdf_b = published_pdf(actor=admin, node=les_b, title="Cohort B Public PDF")
    q_a = published_question(actor=admin, node=les_a)

    student_b = create_user(email="sec01cde-b@example.com", cohort=cohort_b, with_trial=True)
    client = APIClient()
    client.force_authenticate(student_b)

    # SEC-01C: progress dashboard excludes Cohort A PDF; complete_lesson denies Cohort A lesson
    dash = client.get("/api/v1/learning/dashboard")
    assert dash.status_code == 200
    recent_ids = [item["learning_object_id"] for item in dash.json()["recent_content"]]
    assert str(pdf_a.id) not in recent_ids
    assert str(pdf_b.id) in recent_ids

    complete_denied = client.post(
        f"/api/v1/progress/lessons/{les_a.id}/complete", {"expected_revision": 0}, format="json"
    )
    assert complete_denied.status_code == 403

    # SEC-01D: community resolve_context blocks cross-cohort lesson, PDF, question
    for ctype, cid in (
        (LearningContextType.LESSON, les_a.id),
        (LearningContextType.LEARNING_OBJECT, pdf_a.id),
        (LearningContextType.QUESTION, q_a.id),
    ):
        with pytest.raises(CommunityContextError):
            resolve_context(user=student_b, context_type=ctype, context_id=cid)

    # SEC-01E: moderation create_report blocks cross-cohort question & PDF
    for ttype, tid in (
        (Report.TargetType.QUESTION, q_a.id),
        (Report.TargetType.LEARNING_OBJECT, pdf_a.id),
    ):
        with pytest.raises(ModerationRuleError):
            create_report(
                reporter=student_b,
                target_type=ttype,
                target_id=tid,
                reason=Report.Reason.ABUSE,
                description="Cross cohort report attempt should fail closed.",
                client_request_id=uuid4(),
            )
