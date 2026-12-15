"""AI Student Simulation 1.0 planning journeys with real PostgreSQL state."""

from datetime import timedelta
from unittest.mock import patch

import pytest
from django.utils import timezone

from apps.accounts.tests.helpers import create_user
from apps.intelligence.flags import GOOGLE_AI_FLAG_KEYS
from apps.intelligence.models import LearnerConceptState, LearningDecision
from apps.knowledge.models import CanonicalConcept
from apps.study_plans.exam_models import ExamSchedule
from apps.study_plans.models import StudyPlanItem
from apps.study_plans.services import plan_today, profile_for
from apps.study_plans.tests import test_foundation as fixtures
from apps.study_plans.tests.test_api import authenticated_client
from apps.study_plans.tests.test_pkg5_ai import _enable_v3_with_ai
from apps.study_plans.tests.test_v3_curriculum import setup_catalog_plan
from apps.study_plans.v3_models import MasterySnapshot, PlanRevision, StudyPlan
from apps.study_plans.v3_services import create_study_plan, save_availability
from apps.system_configuration.models import ConfigurationEntry

pytestmark = pytest.mark.django_db
curriculum = fixtures.curriculum
MESSAGE = "/api/v1/study-plan/v3/assistant/message"
CONFIRM = "/api/v1/study-plan/v3/assistant/confirm"
PROVIDER = "apps.intelligence.ai_gateway.invoke_ai"


@pytest.fixture
def student(curriculum):
    setup_catalog_plan(curriculum, pages=10)
    user = curriculum["user"]
    _enable_v3_with_ai(user)
    for flag in ("intelligence_core", *GOOGLE_AI_FLAG_KEYS):
        ConfigurationEntry.objects.update_or_create(
            key=flag, defaults={"value": True, "value_type": "boolean"}
        )
    today = plan_today(profile_for(user))
    subject = curriculum["subject"]
    plan = create_study_plan(
        user,
        {
            "title": "Anatomy revision",
            "target_date": today + timedelta(days=8),
            "scopes": [{"catalog_subject_id": subject.pk}],
        },
    )
    return user, authenticated_client(user), today, subject, plan


def test_simulation_current_plan_learning_changes_and_followups(student, curriculum, settings):
    settings.GOOGLE_AI_ENABLED = True
    settings.GOOGLE_AI_STUDENT_APPROVED = True
    user, client, today, subject, _ = student
    period = curriculum["period"]
    period.starts_on = today + timedelta(days=3)
    period.save(update_fields=["starts_on"])
    ExamSchedule.objects.create(
        period=period,
        subject=subject,
        scheduled_on=period.starts_on,
        status="confirmed",
    )
    rest = (today + timedelta(days=1)).isoformat()
    save_availability(user, {"date_minutes": {rest: 0}})
    StudyPlanItem.objects.create(
        user=user,
        title="Personal missed task",
        scheduled_date=today - timedelta(days=1),
    )
    StudyPlanItem.objects.create(
        user=user,
        title="Personal completed task",
        scheduled_date=today,
        status="completed",
        completed_at=timezone.now(),
    )
    assessment = MasterySnapshot.objects.create(
        user=user,
        catalog_subject=subject,
        mastery_score=42,
        sample_size=4,
    )
    concept = CanonicalConcept.objects.create(
        canonical_key="simulation-anatomy",
        title_en="Enamel",
        title_ar="المينا",
        domain="dentistry",
        status="published",
    )
    LearnerConceptState.objects.create(
        user=user,
        concept=concept,
        status="needs_practice",
        evidence_count=4,
        recomputed_at=timezone.now(),
    )
    LearningDecision.objects.create(
        user=user,
        concept=concept,
        decision_type="preventive_review",
        rationale_en="Recent practice showed difficulty with enamel.",
    )
    PlanRevision.objects.create(user=user, trigger="settings_change", reason_codes=["rest_day"])
    settings.GOOGLE_AI_STUDENT_APPROVED = False
    with patch(PROVIDER) as provider:
        first = client.post(MESSAGE, {"message": "How is my progress?"}, format="json")
        assert first.status_code == 200, first.content
        first = first.json()
        assert first["result"]["source"] == "local_plan"
        assert "42" in first["result"]["reply"]
        assert first["thread_token"]

        answer = client.post(
            MESSAGE, {"message": "Why?", "thread_token": first["thread_token"]}, format="json"
        )
        assert answer.status_code == 200
        assert "rest day" in answer.json()["result"]["reply"]

        MasterySnapshot.objects.filter(pk=assessment.pk).update(mastery_score=70)
        updated = client.post(
            MESSAGE,
            {
                "message": "هل تحسنت؟",
                "language": "en",
                "thread_token": answer.json()["thread_token"],
            },
            format="json",
        ).json()
        assert updated["result"]["context_refreshed"] is True
        assert "70" in updated["result"]["reply"]

        other = create_user(
            email="simulation-other@example.test", cohort=user.cohort, with_trial=True
        )
        isolated = (
            authenticated_client(other)
            .post(
                MESSAGE,
                {"message": "Can you see that plan?", "thread_token": first["thread_token"]},
                format="json",
            )
            .json()
        )
        assert isolated["result"]["source"] == "local_plan"
        assert "no active study plan" in isolated["result"]["reply"]
        provider.assert_not_called()


def test_simulation_actions_privacy_and_stale_results(student, settings):
    settings.GOOGLE_AI_STUDENT_APPROVED = False
    user, client, today, _, plan = student
    outsider = create_user(
        email="simulation-outsider@example.test", cohort=user.cohort, with_trial=False
    )
    assert (
        authenticated_client(outsider)
        .post(MESSAGE, {"message": "Read their plan"}, format="json")
        .status_code
        == 403
    )

    with patch(PROVIDER) as provider:
        proposed = client.post(MESSAGE, {"message": "Pause the plan"}, format="json").json()
        assert StudyPlan.objects.get(pk=plan["id"]).status == "active"
        assert proposed["requires_confirmation"]
        other = create_user(
            email="simulation-other@example.test", cohort=user.cohort, with_trial=True
        )
        assert (
            authenticated_client(other)
            .post(CONFIRM, {"confirm_token": proposed["confirm_token"]}, format="json")
            .status_code
            == 404
        )
        save_availability(user, {"date_minutes": {(today + timedelta(days=2)).isoformat(): 0}})
        assert (
            client.post(
                CONFIRM, {"confirm_token": proposed["confirm_token"]}, format="json"
            ).status_code
            == 409
        )
        provider.assert_not_called()
    assert StudyPlan.objects.get(pk=plan["id"]).status == "active"


def test_simulation_confirmed_defer_reuses_receipt_and_preserves_date(student, settings):
    settings.GOOGLE_AI_STUDENT_APPROVED = False
    user, client, today, _, _ = student
    task = StudyPlanItem.objects.create(
        user=user,
        title="Deferred revision",
        scheduled_date=today - timedelta(days=1),
    )
    later = (today + timedelta(days=4)).isoformat()
    with patch(PROVIDER) as provider:
        proposed = client.post(
            MESSAGE, {"message": f"Defer my overdue task until {later}"}, format="json"
        ).json()
        provider.assert_not_called()
    assert proposed["args"]["task_id"] == str(task.pk)
    request = {"confirm_token": proposed["confirm_token"]}
    assert client.post(CONFIRM, request, format="json").status_code == 200
    task.refresh_from_db()
    revision = task.revision
    assert task.status == StudyPlanItem.Status.DEFERRED
    assert task.scheduled_date.isoformat() == later
    assert client.post(CONFIRM, request, format="json").status_code == 200
    task.refresh_from_db()
    assert task.revision == revision
