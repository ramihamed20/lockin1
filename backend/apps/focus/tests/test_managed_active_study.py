from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from typing import Any
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.contrib.auth.models import Group
from django.db import close_old_connections, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.roles import Role
from apps.accounts.tests.helpers import create_user
from apps.content.active_study import plan_payload
from apps.content.models import ActiveStudyQuestionContent, ActiveStudySettings
from apps.content.tests.helpers import published_pdf
from apps.education.tests.helpers import create_admin, published_path
from apps.entitlements.models import EntitlementDefinition, EntitlementGrant
from apps.review.models import ReviewItem
from apps.xp.models import XpTransaction

from ..managed_active_study import (
    ManagedActiveStudyRuleError,
    abandon,
    answer,
    availability,
    complete_part_reading,
    continue_anyway,
    discard_open_attempt,
    questions,
    restart,
    start,
    study_again,
    submit,
)
from ..models import ActiveStudyAnswer, ActiveStudyAttempt, ActiveStudyRun

pytestmark = pytest.mark.django_db


def _question(label: str) -> dict[str, object]:
    return {
        "question": f"Question {label}?",
        "options": {"A": f"A {label}", "B": f"B {label}", "C": f"C {label}", "D": f"D {label}"},
        "correct_answer": "B",
        "explanation": f"Explanation {label}.",
    }


def _payload(parts: int = 4) -> dict[str, object]:
    return {
        "parts": [
            {"part": part, "questions": [_question(f"P{part}-{index}") for index in range(1, 16)]}
            for part in range(1, parts + 1)
        ],
        "final_exam": {"questions": [_question(f"F-{index}") for index in range(1, 51)]},
    }


def _setup() -> tuple[Any, Any, Any]:
    admin = create_admin()
    _, subject, _ = published_path(admin=admin)
    sheet = published_pdf(actor=admin, node=subject, title="Active PDF")
    settings = ActiveStudySettings.objects.create(
        sheet=sheet, enabled=True, total_pdf_pages=22, excluded_start_pages=1
    )
    plan = plan_payload(total_pdf_pages=22, excluded_start_pages=1, excluded_end_pages=0)
    medium = next(item for item in plan["difficulties"] if item["difficulty"] == "medium")
    ActiveStudyQuestionContent.objects.create(
        sheet=sheet,
        difficulty="medium",
        payload=_payload(),
        plan_signature={
            "number_of_parts": medium["number_of_parts"],
            "page_ranges": medium["page_ranges"],
        },
        checkpoint_question_count=60,
        final_exam_question_count=50,
        created_by=admin,
        updated_by=admin,
    )
    return create_user(), sheet, settings


def _open_checkpoint(user: Any, sheet: Any) -> tuple[Any, dict[str, Any]]:
    run, _ = start(user=user, sheet_id=sheet.id, difficulty="medium")
    complete_part_reading(user=user, run_id=run.id)
    return run, questions(user=user, run_id=run.id)


def _answer_count(user: Any, run: Any, payload: dict[str, Any], count: int) -> None:
    for item in payload["questions"]:
        selected = "B" if item["position"] <= count else "A"
        answer(
            user=user,
            run_id=run.id,
            attempt_id=payload["attempt_id"],
            position=item["position"],
            selected_answer=selected,
        )


def _grant_focus(user: Any) -> None:
    EntitlementGrant.objects.create(
        user=user,
        entitlement=EntitlementDefinition.objects.get(code="focus.workspace"),
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=uuid4(),
        starts_at=timezone.now() - timedelta(minutes=1),
    )


def _client(user: Any) -> APIClient:
    client = APIClient()
    client.force_authenticate(user)
    return client


def test_ready_availability_uses_the_existing_content_status_and_resumes() -> None:
    user, sheet, _ = _setup()
    before = availability(user=user, sheet_id=sheet.id)
    medium = next(item for item in before["difficulties"] if item["difficulty"] == "medium")
    assert medium["status"] == "ready"
    run, created = start(user=user, sheet_id=sheet.id, difficulty="medium")
    resumed, created_again = start(user=user, sheet_id=sheet.id, difficulty="medium")
    assert created is True and created_again is False and resumed.id == run.id
    assert run.current_page_range if False else run.current_part == 1


def test_true_false_question_uses_the_managed_answer_and_review_flow() -> None:
    user, sheet, _ = _setup()
    content = ActiveStudyQuestionContent.objects.get(sheet=sheet, difficulty="medium")
    content.payload["parts"][0]["questions"][0] = {
        "type": "true_false",
        "question": "Enamel is mineralized.",
        "correct_answer": True,
        "explanation": "Enamel has a mineralized matrix.",
    }
    content.save(update_fields=("payload", "updated_at"))
    run, payload = _open_checkpoint(user, sheet)
    assert payload["questions"][0]["question_type"] == "true_false"
    assert payload["questions"][0]["options"] == {"T": "True", "F": "False"}
    first = answer(
        user=user,
        run_id=run.id,
        attempt_id=payload["attempt_id"],
        position=1,
        selected_answer="F",
    )
    assert first["correct"] is False
    assert first["correct_answer"] == "T"
    assert first["explanation"] == "Enamel has a mineralized matrix."
    assert (
        answer(
            user=user,
            run_id=run.id,
            attempt_id=payload["attempt_id"],
            position=1,
            selected_answer="F",
        )["correct"]
        is False
    )
    with pytest.raises(ManagedActiveStudyRuleError):
        answer(
            user=user,
            run_id=run.id,
            attempt_id=payload["attempt_id"],
            position=2,
            selected_answer="T",
        )
    assert ActiveStudyAnswer.objects.filter(attempt_id=payload["attempt_id"]).count() == 1
    assert ReviewItem.objects.filter(user=user).exists()


def test_true_false_checkpoint_submits_through_the_student_api() -> None:
    # The service accepted T/F while the answer endpoint's serializer still
    # allowed only A-D, so a checkpoint with a true/false question answered
    # 400 on its first answer and could never be submitted.
    user, sheet, _ = _setup()
    _grant_focus(user)
    content = ActiveStudyQuestionContent.objects.get(sheet=sheet, difficulty="medium")
    for index, correct in ((0, True), (1, False)):
        content.payload["parts"][0]["questions"][index] = {
            "type": "true_false",
            "question": f"Statement {index}?",
            "correct_answer": correct,
            "explanation": "Because.",
        }
    content.save(update_fields=("payload", "updated_at"))
    client = _client(user)
    run = client.post(
        "/api/v1/focus/managed-active-study/start",
        {"sheet_id": str(sheet.id), "difficulty": "medium"},
        format="json",
    ).json()["run"]
    client.post(
        f"/api/v1/focus/managed-active-study/{run['id']}/complete-reading", {}, format="json"
    )
    quiz = client.get(f"/api/v1/focus/managed-active-study/{run['id']}/questions").json()
    selected = {1: "T", 2: "F"}
    for question in quiz["questions"]:
        response = client.post(
            f"/api/v1/focus/managed-active-study/{run['id']}/answer",
            {
                "attempt_id": quiz["attempt_id"],
                "position": question["position"],
                "selected_answer": selected.get(question["position"], "B"),
            },
            format="json",
        )
        assert response.status_code == 200, response.json()
    # A key the question does not offer is still refused, by the question's own rule.
    wrong_key = client.post(
        f"/api/v1/focus/managed-active-study/{run['id']}/answer",
        {"attempt_id": quiz["attempt_id"], "position": 3, "selected_answer": "T"},
        format="json",
    )
    assert wrong_key.status_code == 400
    assert wrong_key.json()["error"]["code"] == "focus_rule_rejected"

    submitted = client.post(
        f"/api/v1/focus/managed-active-study/{run['id']}/submit",
        {"attempt_id": quiz["attempt_id"]},
        format="json",
    )
    assert submitted.status_code == 200, submitted.json()
    assert submitted.json()["result"]["passed"] is True
    assert submitted.json()["result"]["score"] == 15
    assert submitted.json()["run"]["current_part"] == 2
    assert submitted.json()["run"]["stage"] == "reading"


def test_configured_short_checkpoint_uses_the_same_pass_fraction() -> None:
    user, sheet, settings = _setup()
    settings.questions_per_checkpoint = 3
    settings.final_exam_questions = 2
    settings.save(update_fields=("questions_per_checkpoint", "final_exam_questions"))
    content = ActiveStudyQuestionContent.objects.get(sheet=sheet, difficulty="medium")
    for part in content.payload["parts"]:
        part["questions"] = part["questions"][:3]
    content.payload["final_exam"]["questions"] = content.payload["final_exam"]["questions"][:2]
    content.checkpoint_question_count = 12
    content.final_exam_question_count = 2
    content.save(
        update_fields=("payload", "checkpoint_question_count", "final_exam_question_count")
    )
    run, quiz = _open_checkpoint(user, sheet)
    assert len(quiz["questions"]) == 3
    for position, selected in ((1, "B"), (2, "B"), (3, "B")):
        answer(
            user=user,
            run_id=run.id,
            attempt_id=quiz["attempt_id"],
            position=position,
            selected_answer=selected,
        )
    advanced, result = submit(user=user, run_id=run.id, attempt_id=quiz["attempt_id"])
    assert result["score"] == 3
    assert result["passed"] is True
    assert advanced.current_part == 2


def test_resuming_an_existing_run_refreshes_ranges_without_resetting_progress() -> None:
    user, sheet, settings = _setup()
    run, _ = start(user=user, sheet_id=sheet.id, difficulty="medium")
    run.current_part = 2
    run.completed_parts = [1]
    run.unlocked_pages = run.plan_signature["page_ranges"][1]["end_page"]
    run.save(update_fields=("current_part", "completed_parts", "unlocked_pages", "updated_at"))

    settings.excluded_start_pages = 2
    settings.save(update_fields=("excluded_start_pages", "updated_at"))
    plan = plan_payload(total_pdf_pages=22, excluded_start_pages=2, excluded_end_pages=0)
    medium = next(item for item in plan["difficulties"] if item["difficulty"] == "medium")
    content = ActiveStudyQuestionContent.objects.get(sheet=sheet, difficulty="medium")
    content.plan_signature = {
        "number_of_parts": medium["number_of_parts"],
        "page_ranges": medium["page_ranges"],
    }
    content.save(update_fields=("plan_signature", "updated_at"))

    resumed, created = start(user=user, sheet_id=sheet.id, difficulty="medium")

    assert created is False
    assert resumed.id == run.id
    assert resumed.current_part == 2
    assert resumed.completed_parts == [1]
    assert resumed.plan_signature == content.plan_signature
    assert resumed.unlocked_pages == medium["page_ranges"][1]["end_page"]


def test_availability_is_per_difficulty_and_pdf_rendering_is_not_a_readiness_input() -> None:
    user, sheet, settings = _setup()
    payload = availability(user=user, sheet_id=sheet.id)
    by_difficulty = {item["difficulty"]: item for item in payload["difficulties"]}
    assert by_difficulty["medium"]["status"] == "ready"
    assert by_difficulty["easy"]["status"] == "not_configured"

    # Browser PDF.js failures never reach this server-owned calculation.
    settings.refresh_from_db()
    unchanged = availability(user=user, sheet_id=sheet.id)
    assert (
        next(item for item in unchanged["difficulties"] if item["difficulty"] == "medium")["status"]
        == "ready"
    )


def test_checkpoint_passing_and_low_score_choices_preserve_attempt_history() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    _answer_count(user, run, payload, 12)
    run, result = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"])
    assert result["passed"] is True
    assert run.current_part == 2

    complete_part_reading(user=user, run_id=run.id)
    payload = questions(user=user, run_id=run.id)
    _answer_count(user, run, payload, 11)
    run, result = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"])
    assert result["passed"] is False
    assert run.stage == ActiveStudyRun.Stage.CHECKPOINT_RESULT
    retried = study_again(user=user, run_id=run.id)
    assert retried.current_part == 2 and retried.stage == ActiveStudyRun.Stage.READING
    assert ActiveStudyAttempt.objects.filter(run=run, part_number=2).count() == 1

    complete_part_reading(user=user, run_id=run.id)
    payload = questions(user=user, run_id=run.id)
    _answer_count(user, run, payload, 11)
    run, _ = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"])
    run = continue_anyway(user=user, run_id=run.id)
    assert run.current_part == 3
    assert ActiveStudyAttempt.objects.filter(run=run, part_number=2).count() == 2
    assert ActiveStudyAttempt.objects.filter(run=run, part_number=2, continued_anyway=True).exists()


def test_final_exam_requires_all_parts_and_awards_completion_xp_once() -> None:
    user, sheet, _ = _setup()
    run, _ = start(user=user, sheet_id=sheet.id, difficulty="medium")
    with pytest.raises(ManagedActiveStudyRuleError):
        questions(user=user, run_id=run.id)
    for _ in range(4):
        complete_part_reading(user=user, run_id=run.id)
        payload = questions(user=user, run_id=run.id)
        _answer_count(user, run, payload, 12)
        run, _ = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"])
    assert run.stage == ActiveStudyRun.Stage.FINAL
    final = questions(user=user, run_id=run.id)
    _answer_count(user, run, final, 40)
    run, result = submit(user=user, run_id=run.id, attempt_id=final["attempt_id"])
    assert result["passed"] is True and result["completed"] is True
    assert XpTransaction.objects.filter(user=user, rule_code="active_study_medium_v1").count() == 1
    _, repeated = submit(user=user, run_id=run.id, attempt_id=final["attempt_id"])
    assert repeated["already_submitted"] is True
    assert XpTransaction.objects.filter(user=user, rule_code="active_study_medium_v1").count() == 1


def test_admin_configured_real_sheet_completes_through_student_managed_api() -> None:
    admin = create_admin(email="active-study-api-admin@example.com")
    _, subject, _ = published_path(admin=admin)
    sheet = published_pdf(actor=admin, node=subject, title="Managed API sheet")
    admin_client = _client(admin)
    configured = admin_client.patch(
        f"/api/v1/operations/admin/content/sheets/{sheet.id}/active-study",
        {
            "expected_revision": 0,
            "enabled": True,
            "total_pdf_pages": 22,
            "excluded_start_pages": 1,
            "excluded_end_pages": 0,
        },
        format="json",
    )
    assert configured.status_code == 200
    imported = admin_client.put(
        f"/api/v1/operations/admin/content/sheets/{sheet.id}/active-study/questions/medium",
        {"expected_revision": 0, "payload": _payload()},
        format="json",
    )
    assert imported.status_code == 200

    student = create_user(email="active-study-api-student@example.com")
    _grant_focus(student)
    client = _client(student)
    started = client.post(
        "/api/v1/focus/managed-active-study/start",
        {"sheet_id": str(sheet.id), "difficulty": "medium"},
        format="json",
    )
    assert started.status_code == 201
    run = started.json()["run"]

    for _ in range(4):
        opened = client.post(
            f"/api/v1/focus/managed-active-study/{run['id']}/complete-reading", {}, format="json"
        )
        assert opened.status_code == 200
        quiz = client.get(f"/api/v1/focus/managed-active-study/{run['id']}/questions").json()
        for question in quiz["questions"]:
            answer_response = client.post(
                f"/api/v1/focus/managed-active-study/{run['id']}/answer",
                {
                    "attempt_id": quiz["attempt_id"],
                    "position": question["position"],
                    "selected_answer": "B",
                },
                format="json",
            )
            assert answer_response.status_code == 200
        submitted = client.post(
            f"/api/v1/focus/managed-active-study/{run['id']}/submit",
            {"attempt_id": quiz["attempt_id"]},
            format="json",
        )
        assert submitted.status_code == 200
        run = submitted.json()["run"]

    assert run["stage"] == "final"
    final = client.get(f"/api/v1/focus/managed-active-study/{run['id']}/questions").json()
    for question in final["questions"]:
        selected = "B" if question["position"] <= 40 else "A"
        assert (
            client.post(
                f"/api/v1/focus/managed-active-study/{run['id']}/answer",
                {
                    "attempt_id": final["attempt_id"],
                    "position": question["position"],
                    "selected_answer": selected,
                },
                format="json",
            ).status_code
            == 200
        )
    completed = client.post(
        f"/api/v1/focus/managed-active-study/{run['id']}/submit",
        {"attempt_id": final["attempt_id"]},
        format="json",
    )

    assert completed.status_code == 200
    assert completed.json()["result"]["completed"] is True
    assert completed.json()["result"]["xp_awarded"] > 0
    assert ReviewItem.objects.filter(user=student, canonical_key__contains=":final:").count() == 10


def test_legacy_api_refuses_new_runs_but_keeps_existing_runtime_intact() -> None:
    student = create_user(email="legacy-start-disabled@example.com")
    _grant_focus(student)

    response = _client(student).post(
        "/api/v1/focus/active-study/start",
        {
            "material_slug": "oral-histology",
            "sheet_slug": "sheet-4",
            "difficulty": "medium",
            "page_count": 16,
        },
        format="json",
    )

    assert response.status_code == 400
    assert "managed sheet reader" in response.json()["error"]["message"]


def test_final_score_34_does_not_complete_and_records_wrong_answers() -> None:
    user, sheet, _ = _setup()
    run, _ = start(user=user, sheet_id=sheet.id, difficulty="medium")
    for _ in range(4):
        complete_part_reading(user=user, run_id=run.id)
        payload = questions(user=user, run_id=run.id)
        _answer_count(user, run, payload, 12)
        run, _ = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"])
    final = questions(user=user, run_id=run.id)
    _answer_count(user, run, final, 39)
    run, result = submit(user=user, run_id=run.id, attempt_id=final["attempt_id"])
    assert result["passed"] is False and run.status == ActiveStudyRun.Status.ACTIVE
    assert run.stage == ActiveStudyRun.Stage.FINAL_RESULT
    assert ReviewItem.objects.filter(user=user, canonical_key__contains=":final:").count() == 11


def test_answer_is_server_scored_and_cannot_be_rewritten() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    feedback = answer(
        user=user, run_id=run.id, attempt_id=payload["attempt_id"], position=1, selected_answer="A"
    )
    assert feedback["correct"] is False and feedback["correct_answer"] == "B"
    with pytest.raises(ManagedActiveStudyRuleError):
        answer(
            user=user,
            run_id=run.id,
            attempt_id=payload["attempt_id"],
            position=1,
            selected_answer="B",
        )


def _batch(payload: dict[str, Any], count_right: int) -> list[dict[str, Any]]:
    return [
        {
            "position": item["position"],
            "selected_answer": "B" if item["position"] <= count_right else "A",
        }
        for item in payload["questions"]
    ]


def test_submit_with_every_answer_grades_like_answering_one_by_one() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    run, result = submit(
        user=user, run_id=run.id, attempt_id=payload["attempt_id"], answers=_batch(payload, 12)
    )
    assert result["score"] == 12 and result["passed"] is True
    assert [item["position"] for item in result["review"]] == list(range(1, 16))
    assert [item["correct"] for item in result["review"]] == [True] * 12 + [False] * 3
    assert all(item["explanation"] for item in result["review"])
    assert ReviewItem.objects.filter(user=user, canonical_key__contains=":checkpoint:").count() == 3
    assert ActiveStudyAnswer.objects.filter(attempt_id=payload["attempt_id"]).count() == 15


def test_submit_with_answers_costs_far_fewer_queries_than_one_request_per_answer() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    with CaptureQueriesContext(connection) as batch:
        run, _ = submit(
            user=user, run_id=run.id, attempt_id=payload["attempt_id"], answers=_batch(payload, 15)
        )
    complete_part_reading(user=user, run_id=run.id)
    second = questions(user=user, run_id=run.id)
    with CaptureQueriesContext(connection) as sequential:
        _answer_count(user, run, second, 15)
        submit(user=user, run_id=run.id, attempt_id=second["attempt_id"])
    assert len(batch) < len(sequential) / 2


def test_resubmitting_a_batch_is_idempotent_and_returns_the_same_review() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    answers = _batch(payload, 10)
    _, first = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"], answers=answers)
    _, again = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"], answers=answers)
    assert again["already_submitted"] is True
    assert again["review"] == first["review"]
    assert ActiveStudyAnswer.objects.filter(attempt_id=payload["attempt_id"]).count() == 15
    assert ReviewItem.objects.filter(user=user, canonical_key__contains=":checkpoint:").count() == 5


def test_submit_with_answers_keeps_every_rule_of_the_single_answer_path() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    answer(
        user=user, run_id=run.id, attempt_id=payload["attempt_id"], position=1, selected_answer="A"
    )
    attempt_id = payload["attempt_id"]
    # An answer the student already locked in cannot be rewritten by the batch.
    with pytest.raises(ManagedActiveStudyRuleError):
        submit(user=user, run_id=run.id, attempt_id=attempt_id, answers=_batch(payload, 15))
    # Missing answers are refused, and nothing from the refused batch is kept.
    with pytest.raises(ManagedActiveStudyRuleError):
        submit(user=user, run_id=run.id, attempt_id=attempt_id, answers=_batch(payload, 0)[1:5])
    assert ActiveStudyAnswer.objects.filter(attempt_id=attempt_id).count() == 1
    with pytest.raises(ManagedActiveStudyRuleError):
        submit(
            user=user,
            run_id=run.id,
            attempt_id=attempt_id,
            answers=[{"position": 99, "selected_answer": "A"}],
        )
    with pytest.raises(ManagedActiveStudyRuleError):
        submit(
            user=user,
            run_id=run.id,
            attempt_id=attempt_id,
            answers=[{"position": 2, "selected_answer": "T"}],
        )
    # The one answer kept stays gradable alongside the rest of a good batch.
    rest = [item for item in _batch(payload, 0) if item["position"] != 1]
    _, result = submit(user=user, run_id=run.id, attempt_id=attempt_id, answers=rest)
    assert result["score"] == 0 and len(result["review"]) == 15


def test_submit_endpoint_accepts_answers_and_rejects_unknown_fields() -> None:
    user, sheet, _ = _setup()
    _grant_focus(user)
    run, payload = _open_checkpoint(user, sheet)
    client = _client(user)
    url = f"/api/v1/focus/managed-active-study/{run.id}/submit"
    bad = client.post(
        url,
        {"attempt_id": payload["attempt_id"], "answers": [{"position": 1, "selected_answer": "Z"}]},
        format="json",
    )
    assert bad.status_code == 400
    response = client.post(
        url, {"attempt_id": payload["attempt_id"], "answers": _batch(payload, 15)}, format="json"
    )
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["result"]["passed"] is True and len(body["result"]["review"]) == 15
    assert body["run"]["current_part"] == 2


def test_abandon_retains_attempt_evidence_and_allows_a_fresh_run() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    answer(
        user=user,
        run_id=run.id,
        attempt_id=payload["attempt_id"],
        position=1,
        selected_answer="A",
    )

    abandoned = abandon(user=user, run_id=run.id)
    restarted, created = start(user=user, sheet_id=sheet.id, difficulty="medium")

    assert abandoned.status == ActiveStudyRun.Status.ABANDONED
    assert restarted.id != abandoned.id and created is True
    assert ActiveStudyAttempt.objects.filter(run=abandoned).count() == 1
    assert ActiveStudyAnswer.objects.filter(attempt__run=abandoned).count() == 1


def test_restart_returns_part_one_without_resuming_saved_progress() -> None:
    user, sheet, _ = _setup()
    old, attempt = _open_checkpoint(user, sheet)
    answer(
        user=user,
        run_id=old.id,
        attempt_id=attempt["attempt_id"],
        position=1,
        selected_answer="A",
    )
    old.current_part = 2
    old.completed_parts = [1]
    old.save(update_fields=("current_part", "completed_parts"))

    fresh = restart(user=user, run_id=old.id)
    old.refresh_from_db()
    resumed, created = start(user=user, sheet_id=sheet.id, difficulty="medium")

    assert old.status == ActiveStudyRun.Status.ABANDONED
    assert fresh.id != old.id and fresh.current_part == 1
    assert fresh.completed_parts == [] and fresh.stage == ActiveStudyRun.Stage.READING
    assert resumed.id == fresh.id and created is False
    assert ActiveStudyAnswer.objects.filter(attempt__run=old).count() == 1


def test_restart_action_is_scoped_to_the_student_who_owns_the_run() -> None:
    owner, sheet, _ = _setup()
    other = create_user(email="active-study-reset-other@example.com")
    _grant_focus(owner)
    _grant_focus(other)
    run, _ = start(user=owner, sheet_id=sheet.id, difficulty="medium")
    path = f"/api/v1/focus/managed-active-study/{run.id}/restart"

    denied = _client(other).post(path, {}, format="json")
    assert denied.status_code == 400
    accepted = _client(owner).post(path, {}, format="json")
    assert accepted.status_code == 200
    assert accepted.json()["run"]["id"] != str(run.id)
    assert accepted.json()["run"]["current_part"] == 1


def test_discard_open_attempt_restarts_the_checkpoint_without_touching_completed_parts() -> None:
    user, sheet, _ = _setup()
    run, first = _open_checkpoint(user, sheet)
    _answer_count(user, run, first, 15)
    submit(user=user, run_id=run.id, attempt_id=first["attempt_id"])
    complete_part_reading(user=user, run_id=run.id)
    second = questions(user=user, run_id=run.id)
    for position in (1, 2, 3):
        answer(
            user=user,
            run_id=run.id,
            attempt_id=second["attempt_id"],
            position=position,
            selected_answer="B",
        )

    discarded = discard_open_attempt(user=user, run_id=run.id)
    fresh = questions(user=user, run_id=run.id)

    assert discarded.completed_parts == [1]
    assert discarded.current_part == 2
    assert discarded.stage == ActiveStudyRun.Stage.CHECKPOINT
    assert fresh["attempt_id"] != second["attempt_id"]
    assert all(item["answered"] is None for item in fresh["questions"])
    assert not ActiveStudyAttempt.objects.filter(id=second["attempt_id"]).exists()
    # The passed part-1 attempt and its answers are evidence and stay.
    kept = ActiveStudyAttempt.objects.get(id=first["attempt_id"])
    assert kept.submitted_at is not None and kept.passed is True
    assert ActiveStudyAnswer.objects.filter(attempt=kept).count() == 15


def test_discard_is_refused_outside_a_question_stage_and_for_other_students() -> None:
    owner, sheet, _ = _setup()
    other = create_user(email="active-study-discard-other@example.com")
    _grant_focus(owner)
    _grant_focus(other)
    run, _ = start(user=owner, sheet_id=sheet.id, difficulty="medium")
    path = f"/api/v1/focus/managed-active-study/{run.id}/discard-attempt"

    with pytest.raises(ManagedActiveStudyRuleError):
        discard_open_attempt(user=owner, run_id=run.id)
    _open_checkpoint(owner, sheet)
    assert _client(other).post(path, {}, format="json").status_code == 400
    accepted = _client(owner).post(path, {}, format="json")
    assert accepted.status_code == 200
    assert accepted.json()["run"]["id"] == str(run.id)
    assert accepted.json()["run"]["stage"] == "checkpoint"


def test_restart_rolls_back_abandon_if_fresh_start_fails() -> None:
    user, sheet, _ = _setup()
    run, _ = start(user=user, sheet_id=sheet.id, difficulty="medium")

    with (
        patch(
            "apps.focus.managed_active_study.start",
            side_effect=ManagedActiveStudyRuleError("Unavailable"),
        ),
        pytest.raises(ManagedActiveStudyRuleError, match="Unavailable"),
    ):
        restart(user=user, run_id=run.id)

    run.refresh_from_db()
    assert run.status == ActiveStudyRun.Status.ACTIVE


def test_active_study_runs_are_strictly_isolated_between_students() -> None:
    first, sheet, _ = _setup()
    second = create_user(email="active-study-isolated@example.com")
    first_run, _ = start(user=first, sheet_id=sheet.id, difficulty="medium")
    second_run, _ = start(user=second, sheet_id=sheet.id, difficulty="medium")

    assert first_run.id != second_run.id
    with pytest.raises(ManagedActiveStudyRuleError):
        complete_part_reading(user=second, run_id=first_run.id)
    assert ActiveStudyRun.objects.filter(user=first, sheet=sheet).count() == 1
    assert ActiveStudyRun.objects.filter(user=second, sheet=sheet).count() == 1


@pytest.mark.postgres
def test_managed_run_lock_targets_only_the_run_row() -> None:
    user, sheet, _ = _setup()
    run, _ = start(user=user, sheet_id=sheet.id, difficulty="medium")

    with CaptureQueriesContext(connection) as queries:
        complete_part_reading(user=user, run_id=run.id)

    locking_query = next(
        query["sql"] for query in queries.captured_queries if "FOR UPDATE" in query["sql"]
    )
    assert 'FOR UPDATE OF "focus_activestudyrun"' in locking_query
    assert '"content_learningobject"' not in locking_query.split("FOR UPDATE", maxsplit=1)[1]


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_concurrent_duplicate_answers_create_one_persisted_answer() -> None:
    Group.objects.get_or_create(name=Role.ADMINISTRATOR.value)
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)

    def submit_same_answer() -> dict[str, Any]:
        close_old_connections()
        try:
            return answer(
                user=user,
                run_id=run.id,
                attempt_id=payload["attempt_id"],
                position=1,
                selected_answer="B",
            )
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda _: submit_same_answer(), range(2)))

    assert all(result["correct"] is True for result in results)
    assert (
        ActiveStudyAnswer.objects.filter(
            attempt_id=payload["attempt_id"], question_position=1
        ).count()
        == 1
    )


def test_batch_grading_uses_bounded_answer_queries() -> None:
    """A checkpoint should not SELECT/INSERT each answer separately."""
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    with CaptureQueriesContext(connection) as captured:
        _, result = submit(
            user=user, run_id=run.id, attempt_id=payload["attempt_id"], answers=_batch(payload, 15)
        )
    table = ActiveStudyAnswer._meta.db_table
    reads = [q for q in captured if q["sql"].startswith("SELECT") and f'"{table}"' in q["sql"]]
    writes = [q for q in captured if q["sql"].startswith("INSERT") and f'"{table}"' in q["sql"]]
    print(
        f"GRADING_QUERIES total={len(captured)} "
        f"answer_reads={len(reads)} answer_inserts={len(writes)}"
    )
    assert result["score"] == 15
    assert len(reads) <= 4
    assert len(writes) == 1


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_concurrent_batch_submissions_keep_one_set_of_answers_and_mistakes() -> None:
    Group.objects.get_or_create(name=Role.ADMINISTRATOR.value)
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    barrier = Barrier(2)

    def send() -> dict[str, Any]:
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            _, result = submit(
                user=user,
                run_id=run.id,
                attempt_id=payload["attempt_id"],
                answers=_batch(payload, 12),
            )
            return result
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda _: send(), range(2)))
    assert [item["score"] for item in outcomes] == [12, 12]
    assert sum(bool(item.get("already_submitted")) for item in outcomes) == 1
    assert ActiveStudyAnswer.objects.filter(attempt_id=payload["attempt_id"]).count() == 15
    assert ReviewItem.objects.filter(user=user).count() == 3
    counts = list(ReviewItem.objects.filter(user=user).values_list("mistake_count", flat=True))
    assert counts == [1] * 3


def test_batch_final_exam_preserves_pass_reward_review_and_idempotency() -> None:
    user, sheet, _ = _setup()
    run, _ = start(user=user, sheet_id=sheet.id, difficulty="medium")
    for _ in range(4):
        complete_part_reading(user=user, run_id=run.id)
        payload = questions(user=user, run_id=run.id)
        run, _ = submit(
            user=user, run_id=run.id, attempt_id=payload["attempt_id"], answers=_batch(payload, 15)
        )
    final = questions(user=user, run_id=run.id)
    batch = _batch(final, 40)
    run, result = submit(user=user, run_id=run.id, attempt_id=final["attempt_id"], answers=batch)
    assert result["passed"] and result["score"] == 40 and result["xp_awarded"] > 0
    assert ActiveStudyAnswer.objects.filter(attempt_id=final["attempt_id"]).count() == 50
    assert ReviewItem.objects.filter(user=user, canonical_key__contains=":final:").count() == 10
    assert XpTransaction.objects.filter(user=user).count() == 1
    _, again = submit(user=user, run_id=run.id, attempt_id=final["attempt_id"], answers=batch)
    assert again["already_submitted"] and again["review"] == result["review"]
    assert XpTransaction.objects.filter(user=user).count() == 1


def test_legacy_in_progress_run_without_pass_percent_keeps_started_contract() -> None:
    user, sheet, _ = _setup()
    run, payload = _open_checkpoint(user, sheet)
    # Simulate an in-progress run started before the global 80% policy upgrade.
    run.planning_source = {
        k: v for k, v in (run.planning_source or {}).items() if k != "pass_percent"
    }
    run.save(update_fields=("planning_source",))
    _answer_count(user, run, payload, 10)
    run, result = submit(user=user, run_id=run.id, attempt_id=payload["attempt_id"])
    assert result["passed"] is True
    assert run.current_part == 2


def test_curriculum_uses_managed_study_without_primary_rewards() -> None:
    from apps.content.models import (
        CatalogDocument,
        CatalogSubject,
        LearnFromOthersCampaign,
        LearnFromOthersPreference,
        LearnFromOthersRoute,
    )
    from apps.education.models import AcademicProgram, StudentCohort

    user, sheet, _ = _setup()
    primary = start(user=user, sheet_id=sheet.id, difficulty="medium")[0]
    source_program = AcademicProgram.objects.create(
        code="pilot-source", name_en="Source", name_ar="Source"
    )
    target_program = AcademicProgram.objects.create(
        code="pilot-target", name_en="Target", name_ar="Target"
    )
    user.cohort = StudentCohort.objects.create(
        program=source_program, code="year-2", name_en="Source", name_ar="Source"
    )
    user.save(update_fields=["cohort"])
    target = StudentCohort.objects.create(
        program=target_program, code="year-2", name_en="Target", name_ar="Target"
    )
    version = sheet.published_version
    subject = CatalogSubject.objects.create(
        cohort=target,
        source_node=version.academic_node,
        slug="pilot",
        material_slug="pilot-target-year-2",
        title="Pilot subject",
    )
    CatalogDocument.objects.create(
        material_slug=subject.material_slug,
        sheet_slug="pilot-sheet",
        version=version,
        managed_file=version.assets.get(role="primary").managed_file,
    )
    LearnFromOthersCampaign.objects.update_or_create(id=1, defaults={"enabled": True})
    route = LearnFromOthersRoute.objects.create(
        source=user.cohort, destination=target, sheets=True, enabled=True
    )
    preference = LearnFromOthersPreference.objects.create(user=user, route=route)

    client = _client(user)
    prefix = "/api/v1/focus/curriculum-study"
    scope = f"?curriculum={target.id}"
    body = {"sheet_id": str(sheet.id), "difficulty": "medium"}
    available = client.get(f"{prefix}/sheets/{sheet.id}{scope}")
    assert available.status_code == 200
    assert available.headers["Cache-Control"] == "private, no-store"
    assert client.get(f"{prefix}/{primary.id}/questions{scope}").status_code == 404
    opened = client.post(f"{prefix}/start{scope}", body, format="json")
    assert opened.status_code == 201, opened.json()
    run_id = opened.json()["run"]["id"]
    assert run_id != str(primary.id)
    assert ActiveStudyRun.objects.get(pk=run_id).pilot_route == route
    for _ in range(4):
        assert (
            client.post(f"{prefix}/{run_id}/complete-reading{scope}", {}, format="json").status_code
            == 200
        )
        quiz = client.get(f"{prefix}/{run_id}/questions{scope}").json()
        answers = [
            {"position": item["position"], "selected_answer": "A" if index == 0 else "B"}
            for index, item in enumerate(quiz["questions"])
        ]
        response = client.post(
            f"{prefix}/{run_id}/submit{scope}",
            {"attempt_id": quiz["attempt_id"], "answers": answers},
            format="json",
        )
        assert response.status_code == 200, response.json()
    quiz = client.get(f"{prefix}/{run_id}/questions{scope}").json()
    answers = [{"position": item["position"], "selected_answer": "B"} for item in quiz["questions"]]
    response = client.post(
        f"{prefix}/{run_id}/submit{scope}",
        {"attempt_id": quiz["attempt_id"], "answers": answers},
        format="json",
    )
    assert response.status_code == 200, response.json()
    assert response.json()["result"]["completed"]
    assert not XpTransaction.objects.filter(user=user).exists()
    assert not ReviewItem.objects.filter(user=user).exists()
    preference.enabled = False
    preference.save(update_fields=["enabled"])
    assert client.get(f"{prefix}/{run_id}/questions{scope}").status_code == 404
