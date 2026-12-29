"""Comprehensive regression tests for Written Exam AI grading, retry, and recovery."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal
from io import StringIO
from unittest.mock import patch

import pytest
from django.core.management import CommandError, call_command
from django.db import close_old_connections, connection
from django.utils import timezone

from apps.accounts.tests.helpers import create_user
from apps.audit.models import AuditRecord
from apps.content.tests.test_practice_sets import client_for
from apps.questions.models import (
    WrittenExamAIRequest,
    WrittenExamSession,
)
from apps.questions.written_ai_transport import MAX_RESPONSE_BYTES, parse_provider_response
from apps.questions.written_exam_ai import InferenceError, validate_assessments
from apps.questions.written_exam_grading import local_grade
from apps.questions.written_exam_recovery import recover_pending_sessions
from apps.questions.written_exam_worker import (
    AUTO_RETRY_BACKOFF_SECONDS,
    MAX_BATCH_AUTO_RETRIES,
    claim,
    grade_claimed,
    provider_question,
    tick,
)
from apps.questions.written_exams import Status

from .test_written_exams import (
    BASE,
    QUESTIONS,
    start,
    submit,
)
from .test_written_exams import (
    exam_data as _exam_data_fixture,
)


@pytest.fixture
def written_exam_fixture(settings):
    return _exam_data_fixture.__wrapped__(settings)


def _valid_item(
    question: int,
    criterion_idx: int,
    response: str,
    *,
    verdict: str = "supported",
    slot: int = 0,
    scientific_correctness: str = "correct",
    completeness: str = "complete",
    confidence: float = 0.95,
    feedback: str = "Correct.",
    contradictions: list[str] | None = None,
    evidence: str | None = None,
) -> dict[str, object]:
    return {
        "question": question,
        "criterion": criterion_idx,
        "slot": slot,
        "verdict": verdict,
        "scientific_correctness": scientific_correctness,
        "completeness": completeness,
        "evidence": response if evidence is None else evidence,
        "contradictions": contradictions or [],
        "confidence": confidence,
        "feedback": feedback,
    }


def _enable_ai(settings) -> None:
    settings.WRITTEN_EXAMS_ENABLED = True
    settings.WRITTEN_AI_ENABLED = True
    settings.WRITTEN_AI_ACCOUNT_ID = "a" * 32
    settings.WRITTEN_AI_API_TOKEN = "synthetic-test-token"


# ---------------------------------------------------------------------------
# Grading accuracy & strict schema validation
# ---------------------------------------------------------------------------


def test_validate_assessments_rejects_schema_violations_and_never_fabricates():
    answer = ["انقباض الحجاب الحاجز يوسّع التجويف الصدري."]
    question = QUESTIONS[1]
    batch = [provider_question(0, question, answer, local_grade(question, answer))]
    good = _valid_item(0, 0, answer[0], feedback="إجابة صحيحة.")

    # Valid Arabic answer passes cleanly
    validated = validate_assessments({"items": [good]}, batch)
    assert validated["0"][0]["verdict"] == "supported"

    # Missing items key / extra top-level key
    with pytest.raises(InferenceError, match="^invalid_schema$") as err:
        validate_assessments({"results": [good]}, batch)
    assert err.value.auto_retry and err.value.retryable

    # Partial grading result (missing criterion) is never accepted
    with pytest.raises(InferenceError, match="^invalid_schema$"):
        validate_assessments({"items": []}, batch)

    # Duplicate criterion rejected
    with pytest.raises(InferenceError, match="^invalid_schema$"):
        validate_assessments({"items": [good, good]}, batch)

    # Wrong key name (criterion_id instead of criterion)
    renamed = {**good}
    renamed["criterion_id"] = renamed.pop("criterion")
    with pytest.raises(InferenceError, match="^invalid_schema$"):
        validate_assessments({"items": [renamed]}, batch)

    # Fabricated evidence not in student response
    with pytest.raises(InferenceError, match="^invalid_schema$"):
        validate_assessments({"items": [{**good, "evidence": "not in student text"}]}, batch)

    # Missing evidence on supported verdict downgrades to uncertain (never fabricates)
    downgraded = validate_assessments({"items": [{**good, "evidence": ""}]}, batch)
    assert downgraded["0"][0]["verdict"] == "uncertain"

    # Incorrect scientific assessment with exact quote stays incorrect
    wrong_answer = ["Contraction shrinks the thoracic cavity."]
    wrong_batch = [
        provider_question(0, question, wrong_answer, local_grade(question, wrong_answer))
    ]
    wrong_item = _valid_item(
        0,
        0,
        wrong_answer[0],
        verdict="incorrect",
        scientific_correctness="incorrect",
        completeness="complete",
        confidence=0.96,
    )
    assert (
        validate_assessments({"items": [wrong_item]}, wrong_batch)["0"][0]["verdict"] == "incorrect"
    )

    # Contradictory scientific_correctness on supported verdict downgrades to uncertain
    inconsistent = validate_assessments(
        {"items": [{**good, "scientific_correctness": "incorrect"}]}, batch
    )
    assert inconsistent["0"][0]["verdict"] == "uncertain"


def test_local_grading_is_preserved_and_only_unresolved_criteria_go_to_ai():
    # Mention question: slot 0 exact Arabic match ("الكعبرة"), slot 1 paraphrase needing AI
    question = QUESTIONS[0]
    responses = ["الكعبرة", "medial forearm bone"]
    grade = local_grade(question, responses)
    assert grade["verdicts"] == ["supported", "uncertain"]
    pq = provider_question(0, question, responses, grade)
    assert pq is not None
    assert [c["criterion"] for c in pq["criteria"]] == [1]
    assert pq["criteria"][0]["eligible_slots"] == [1]
    assert "local_signal" not in pq["criteria"][0]


# ---------------------------------------------------------------------------
# Automatic bounded retry, backoff, accounting, and batch reuse
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_recoverable_invalid_json_auto_retries_with_backoff_and_succeeds(
    written_exam_fixture, settings, monkeypatch
):
    exam, student, _ = written_exam_fixture
    _enable_ai(settings)
    client = client_for(student)
    session = start(client, exam)
    answers = {"1": ["The chest cavity expands when the diaphragm contracts."]}
    submit(client, session, answers, ai=True)

    attempts = {"count": 0}

    def flaky_infer(batch, payload):
        attempts["count"] += 1
        if attempts["count"] == 1:
            raise InferenceError(
                "invalid_json",
                retryable=True,
                auto_retry=True,
                detail="content_not_json",
                usage={
                    "input_tokens": 320,
                    "output_tokens": 45,
                    "duration_ms": 410,
                    "reserved_neurons": 18,
                    "provider_neurons": Decimal("4.130000"),
                },
            )
        item = _valid_item(1, 0, answers["1"][0])
        return validate_assessments({"items": [item]}, batch), {
            "input_tokens": 320,
            "output_tokens": 80,
            "duration_ms": 380,
            "reserved_neurons": 18,
            "provider_neurons": Decimal("5.090000"),
            "diagnostic": "fence_unwrapped",
        }

    monkeypatch.setattr("apps.questions.written_exam_worker.infer", flaky_infer)

    # Tick 1: submitted -> queued. Tick 2: grading -> invalid_json -> schedules backoff
    assert tick() and tick()
    attempt = WrittenExamSession.objects.get(pk=session["id"])
    assert attempt.status == Status.GRADING
    assert attempt.failure == "invalid_json"
    assert attempt.next_attempt_at is not None
    assert attempt.responses == answers

    # Student API shows safe auto_retry_scheduled without leaking raw failure code
    payload = client.get(f"{BASE}/sessions/{session['id']}").json()
    assert payload["status"] == Status.GRADING
    assert payload["status_reason"] == "auto_retry_scheduled"
    assert "failure" not in payload
    assert payload["retry_after_seconds"] is not None

    # First call accounting is preserved accurately (billed, not marked rejected)
    first_call = WrittenExamAIRequest.objects.get(session=attempt, batch=0, sequence=1)
    assert first_call.state == "invalid_json"
    assert first_call.input_tokens == 320
    assert first_call.output_tokens == 45
    assert first_call.reserved_neurons == 18
    assert first_call.provider_neurons == Decimal("4.130000")
    assert first_call.diagnostic == "content_not_json"

    # Worker does NOT block or claim before backoff elapses
    assert tick() is False
    assert attempts["count"] == 1

    # Advance past backoff window -> retry runs and completes exam
    future = timezone.now() + timedelta(seconds=AUTO_RETRY_BACKOFF_SECONDS[0] + 2)
    with patch("apps.questions.written_exam_worker.timezone.now", return_value=future):
        assert tick() is True

    attempt.refresh_from_db()
    assert attempt.status == Status.COMPLETED
    assert attempt.failure == ""
    assert attempt.next_attempt_at is None
    assert attempt.responses == answers
    assert attempts["count"] == 2
    assert WrittenExamAIRequest.objects.filter(session=attempt).count() == 2
    second_call = WrittenExamAIRequest.objects.get(session=attempt, batch=0, sequence=2)
    assert second_call.state == "succeeded"
    assert second_call.diagnostic == "fence_unwrapped"


@pytest.mark.django_db
def test_auto_retry_exhaustion_stops_after_two_extra_attempts_and_falls_back_to_review(
    written_exam_fixture, settings, monkeypatch
):
    exam, student, _ = written_exam_fixture
    _enable_ai(settings)
    client = client_for(student)
    session = start(client, exam)
    answers = {"1": ["Thoracic volume increases when contracting."]}
    submit(client, session, answers, ai=True)

    call_count = {"n": 0}

    def always_bad(batch, payload):
        call_count["n"] += 1
        raise InferenceError("invalid_schema", retryable=True, auto_retry=True, detail="bad_keys")

    monkeypatch.setattr("apps.questions.written_exam_worker.infer", always_bad)

    assert tick() and tick()  # Attempt 1 -> backoff 1
    assert call_count["n"] == 1

    t1 = timezone.now() + timedelta(seconds=AUTO_RETRY_BACKOFF_SECONDS[0] + 5)
    with patch("apps.questions.written_exam_worker.timezone.now", return_value=t1):
        assert tick() is True  # Attempt 2 -> backoff 2
    assert call_count["n"] == 2
    mid = WrittenExamSession.objects.get(pk=session["id"])
    assert mid.status == Status.GRADING
    assert mid.next_attempt_at is not None

    t2 = t1 + timedelta(seconds=AUTO_RETRY_BACKOFF_SECONDS[1] + 5)
    with patch("apps.questions.written_exam_worker.timezone.now", return_value=t2):
        assert tick() is True  # Attempt 3 -> exhausted -> pending_review
    assert call_count["n"] == 1 + MAX_BATCH_AUTO_RETRIES == 3

    final = WrittenExamSession.objects.get(pk=session["id"])
    assert final.status == Status.REVIEW
    assert final.failure == "invalid_schema"
    assert final.next_attempt_at is None
    assert final.responses == answers

    # No infinite retry loop
    assert tick() is False
    assert call_count["n"] == 3
    api = client.get(f"{BASE}/sessions/{session['id']}").json()
    assert api["status_reason"] == "manual_review"
    assert api["ai_consent_available"] is False


@pytest.mark.django_db
def test_successful_batch_is_reused_when_second_batch_retries(
    written_exam_fixture, settings, monkeypatch
):
    exam, student, _ = written_exam_fixture
    _enable_ai(settings)
    # 4 discuss questions -> 2 batches (batch 0 has Q0-Q2, batch 1 has Q3)
    exam.questions = [
        {**QUESTIONS[1], "prompt": f"Discuss diaphragm mechanics #{i}."} for i in range(4)
    ]
    exam.save(update_fields=("questions",))
    client = client_for(student)
    session = start(client, exam)
    answers = {
        str(i): [f"Chest space increases when the diaphragm tightens #{i}."] for i in range(4)
    }
    submit(client, session, answers, ai=True)

    seen_batches: list[list[int]] = []
    batch1_attempts = {"n": 0}

    def run(batch, payload):
        q_nums = [q["question"] for q in batch]
        seen_batches.append(q_nums)
        if q_nums == [3]:
            batch1_attempts["n"] += 1
            if batch1_attempts["n"] == 1:
                raise InferenceError("invalid_json", retryable=True, auto_retry=True)
        items = [_valid_item(q["question"], 0, q["responses"][0]) for q in batch]
        return validate_assessments({"items": items}, batch), {
            "input_tokens": 100,
            "output_tokens": 50,
        }

    monkeypatch.setattr("apps.questions.written_exam_worker.infer", run)

    # submitted->queued, batch 0 succeeds (persists grading), batch 1 fails once (backoff)
    assert tick() and tick() and tick()
    assert seen_batches == [[0, 1, 2], [3]]

    future = timezone.now() + timedelta(seconds=AUTO_RETRY_BACKOFF_SECONDS[0] + 5)
    with patch("apps.questions.written_exam_worker.timezone.now", return_value=future):
        assert tick() is True

    # Batch 0 was NEVER resent!
    assert seen_batches == [[0, 1, 2], [3], [3]]
    finished = WrittenExamSession.objects.get(pk=session["id"])
    assert finished.status == Status.COMPLETED
    assert finished.score_hundredths == 1000


# ---------------------------------------------------------------------------
# Student AI consent recovery flow
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_consent_missing_student_recovery_applies_privacy_and_completes(
    written_exam_fixture, settings, monkeypatch
):
    exam, student, staff = written_exam_fixture
    # Initially AI unavailable -> student submits without consent (simulating prod outage)
    settings.WRITTEN_EXAMS_ENABLED = True
    settings.WRITTEN_AI_ENABLED = False
    client = client_for(student)
    session = start(client, exam)
    assert session["ai_available"] is False
    answers = {
        "0": ["radius", "ulna"],
        "1": ["Chest cavity widens on contraction."],
    }
    submit(client, session, answers, ai=False)
    assert tick() and tick()

    pending = WrittenExamSession.objects.get(pk=session["id"])
    assert pending.status == Status.REVIEW
    assert pending.failure == "consent_missing"
    assert pending.allow_ai is False

    # While AI is still off, consent recovery button is unavailable
    api_off = client.get(f"{BASE}/sessions/{session['id']}").json()
    assert api_off["ai_consent_available"] is False
    assert api_off["status_reason"] == "consent_required"

    # Restore AI credentials -> consent recovery becomes available
    _enable_ai(settings)
    api_on = client.get(f"{BASE}/sessions/{session['id']}").json()
    assert api_on["ai_consent_available"] is True
    assert api_on["status_reason"] == "consent_required"

    # Unauthorized user cannot authorize another student's session
    other = create_user(email="other-student@example.com", cohort=student.cohort, with_trial=True)
    assert (
        client_for(other)
        .post(f"{BASE}/sessions/{session['id']}/authorize-ai", {"allow_ai": True}, format="json")
        .status_code
        == 404
    )
    # allow_ai=False is rejected
    assert (
        client.post(
            f"{BASE}/sessions/{session['id']}/authorize-ai", {"allow_ai": False}, format="json"
        ).status_code
        == 400
    )
    # Stale revision returns 409
    assert (
        client.post(
            f"{BASE}/sessions/{session['id']}/authorize-ai",
            {"allow_ai": True, "revision": 1},
            format="json",
        ).status_code
        == 409
    )

    # Explicit student authorization requeues cleanly and preserves answers
    auth_resp = client.post(
        f"{BASE}/sessions/{session['id']}/authorize-ai",
        {"allow_ai": True, "revision": api_on["revision"]},
        format="json",
    )
    assert auth_resp.status_code == 200, auth_resp.content
    assert auth_resp.json()["status"] == Status.QUEUED

    # Duplicate authorization call is idempotent
    dup_resp = client.post(
        f"{BASE}/sessions/{session['id']}/authorize-ai",
        {"allow_ai": True, "revision": api_on["revision"]},
        format="json",
    )
    assert dup_resp.status_code == 200
    assert dup_resp.json()["status"] == Status.QUEUED

    def infer_ok(batch, payload):
        item = _valid_item(1, 0, answers["1"][0])
        return validate_assessments({"items": [item]}, batch), {
            "input_tokens": 200,
            "output_tokens": 60,
        }

    monkeypatch.setattr("apps.questions.written_exam_worker.infer", infer_ok)
    assert tick() is True

    done = WrittenExamSession.objects.get(pk=session["id"])
    assert done.status == Status.COMPLETED
    assert done.allow_ai is True
    assert done.responses == answers


@pytest.mark.django_db
def test_consent_recovery_still_protects_student_full_name_privacy(
    written_exam_fixture, settings, monkeypatch
):
    exam, student, _ = written_exam_fixture
    _enable_ai(settings)
    client = client_for(student)
    session = start(client, exam)
    private_answer = f"My name {student.full_name} says the chest cavity widens."
    submit(client, session, {"1": [private_answer]}, ai=False)
    assert tick() and tick()

    monkeypatch.setattr(
        "apps.questions.written_exam_worker.infer",
        lambda *args: pytest.fail("Private answer must never be sent to Cloudflare"),
    )
    resp = client.post(
        f"{BASE}/sessions/{session['id']}/authorize-ai", {"allow_ai": True}, format="json"
    )
    assert resp.status_code == 200
    assert tick() is True
    refreshed = WrittenExamSession.objects.get(pk=session["id"])
    assert refreshed.status == Status.REVIEW
    assert 1 in refreshed.snapshot.get("private_answers", [])
    assert WrittenExamAIRequest.objects.count() == 0


# ---------------------------------------------------------------------------
# Operator recovery management command & service
# ---------------------------------------------------------------------------


@pytest.mark.django_db
def test_recover_written_exams_command_dry_run_apply_audit_and_idempotency(
    written_exam_fixture, settings, monkeypatch
):
    exam, student, staff = written_exam_fixture
    _enable_ai(settings)
    client = client_for(student)

    # 1. Eligible pending_review session (allow_ai=True, failure=invalid_json, 1 failed call)
    s_eligible = start(client, exam)
    submit(client, s_eligible, {"1": ["Thoracic cavity gets larger."]}, ai=True)
    eligible_obj = WrittenExamSession.objects.get(pk=s_eligible["id"])
    eligible_obj.status = Status.REVIEW
    eligible_obj.failure = "invalid_json"
    eligible_obj.save(update_fields=("status", "failure"))
    WrittenExamAIRequest.objects.create(
        session=eligible_obj,
        batch=0,
        sequence=1,
        model=settings.WRITTEN_AI_MODEL,
        state="invalid_json",
    )

    # 2. Ineligible consent_missing session (allow_ai=False -> must NEVER be forced True)
    other = create_user(email="consent-missing@example.com", cohort=student.cohort, with_trial=True)
    s_no_consent = start(client_for(other), exam)
    submit(client_for(other), s_no_consent, {"1": ["Thoracic cavity gets larger."]}, ai=False)
    assert tick() and tick()
    no_consent_obj = WrittenExamSession.objects.get(pk=s_no_consent["id"])
    assert no_consent_obj.status == Status.REVIEW and no_consent_obj.failure == "consent_missing"

    # 3. Ineligible connection_unknown session (ambiguous billing -> skip)
    third = create_user(email="conn-unknown@example.com", cohort=student.cohort, with_trial=True)
    s_conn = start(client_for(third), exam)
    submit(client_for(third), s_conn, {"1": ["Thoracic cavity gets larger."]}, ai=True)
    conn_obj = WrittenExamSession.objects.get(pk=s_conn["id"])
    conn_obj.status = Status.REVIEW
    conn_obj.failure = "connection_unknown"
    conn_obj.save(update_fields=("status", "failure"))
    WrittenExamAIRequest.objects.create(
        session=conn_obj,
        batch=0,
        sequence=1,
        model=settings.WRITTEN_AI_MODEL,
        state="connection_unknown",
    )

    # Broad --apply without --session-id or --all-eligible is refused
    with pytest.raises(CommandError, match="Refusing broad --apply"):
        call_command("recover_written_exams", apply=True)

    # Dry-run inspects without mutating
    dry_out = StringIO()
    call_command("recover_written_exams", dry_run=True, as_json=True, stdout=dry_out)
    dry_data = json.loads(dry_out.getvalue())
    assert dry_data["dry_run"] is True
    assert dry_data["eligible_count"] == 1
    assert dry_data["recovered_count"] == 0
    assert dry_data["eligible"][0]["session_id"] == str(eligible_obj.pk)
    skipped_by_id = {row["session_id"]: row["reason"] for row in dry_data["skipped"]}
    assert skipped_by_id[str(no_consent_obj.pk)] == "consent_missing"
    assert skipped_by_id[str(conn_obj.pk)].startswith("unrecoverable_failure:")
    assert WrittenExamSession.objects.get(pk=eligible_obj.pk).status == Status.REVIEW

    # Apply with explicit --session-id and staff actor
    apply_out = StringIO()
    call_command(
        "recover_written_exams",
        apply=True,
        session_ids=[str(eligible_obj.pk)],
        actor_email=staff.email,
        reason="Recover post-parser-fix session",
        as_json=True,
        stdout=apply_out,
    )
    apply_data = json.loads(apply_out.getvalue())
    assert apply_data["recovered_count"] == 1
    eligible_obj.refresh_from_db()
    assert eligible_obj.status == Status.QUEUED
    assert eligible_obj.failure == ""
    assert eligible_obj.responses == {"1": ["Thoracic cavity gets larger."]}
    # Consent-missing session untouched
    no_consent_obj.refresh_from_db()
    assert no_consent_obj.allow_ai is False
    assert no_consent_obj.status == Status.REVIEW

    # Audit log recorded
    assert (
        AuditRecord.objects.filter(
            action="questions.written_exam_recovered",
            target_id=str(eligible_obj.pk),
            actor=staff,
        ).count()
        == 1
    )

    # Idempotent second run does not requeue or duplicate audit record
    second_report = recover_pending_sessions(session_ids=[eligible_obj.pk], dry_run=False)
    assert second_report.recovered == []
    assert second_report.skipped[0]["reason"] == "already_active"
    assert (
        AuditRecord.objects.filter(
            action="questions.written_exam_recovered", target_id=str(eligible_obj.pk)
        ).count()
        == 1
    )

    # Worker grades recovered session and completes exam using sequence=2
    monkeypatch.setattr(
        "apps.questions.written_exam_worker.infer",
        lambda batch, payload: (
            validate_assessments(
                {"items": [_valid_item(1, 0, "Thoracic cavity gets larger.")]}, batch
            ),
            {"input_tokens": 180, "output_tokens": 60},
        ),
    )
    assert tick() is True
    eligible_obj.refresh_from_db()
    assert eligible_obj.status == Status.COMPLETED
    assert WrittenExamAIRequest.objects.filter(session=eligible_obj).count() == 2


# ---------------------------------------------------------------------------
# Concurrency & duplicate completion prevention (PostgreSQL)
# ---------------------------------------------------------------------------


@pytest.mark.postgres
@pytest.mark.django_db(transaction=True)
def test_concurrent_workers_do_not_send_duplicate_ai_calls(
    written_exam_fixture, settings, monkeypatch
):
    exam, student, _ = written_exam_fixture
    assert connection.vendor == "postgresql"
    _enable_ai(settings)
    client = client_for(student)
    session = start(client, exam)
    answers = {"1": ["The diaphragm contraction increases chest volume."]}
    submit(client, session, answers, ai=True)
    assert tick() is True  # submitted -> queued

    calls: list[int] = []

    def slow_infer(batch, payload):
        calls.append(len(batch))
        return validate_assessments({"items": [_valid_item(1, 0, answers["1"][0])]}, batch), {
            "input_tokens": 120,
            "output_tokens": 40,
        }

    monkeypatch.setattr("apps.questions.written_exam_worker.infer", slow_infer)

    def run_worker(_: int) -> bool:
        close_old_connections()
        try:
            claimed = claim()
            if claimed is None:
                return False
            grade_claimed(claimed)
            return True
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(run_worker, range(3)))

    assert sum(results) == 1
    assert len(calls) == 1
    assert WrittenExamAIRequest.objects.filter(session_id=session["id"]).count() == 1
    finished = WrittenExamSession.objects.get(pk=session["id"])
    assert finished.status == Status.COMPLETED


@pytest.mark.django_db
def test_duplicate_completion_does_not_emit_duplicate_events(
    written_exam_fixture, settings, monkeypatch, django_capture_on_commit_callbacks
):
    exam, student, _ = written_exam_fixture
    _enable_ai(settings)
    client = client_for(student)
    session = start(client, exam)
    submit(client, session, {"1": [QUESTIONS[1]["reference_answer"]]})

    published = []
    monkeypatch.setattr(
        "apps.questions.written_exams.publish_after_commit",
        lambda event: published.append(event),
    )
    with django_capture_on_commit_callbacks(execute=True):
        assert tick() and tick()
    assert len(published) == 1

    # Re-running complete() on an already-completed session emits zero extra events
    from apps.questions.written_exams import complete

    attempt = WrittenExamSession.objects.get(pk=session["id"])
    with django_capture_on_commit_callbacks(execute=True):
        complete(attempt)
    assert len(published) == 1


@pytest.mark.django_db
def test_admin_settings_and_check_written_ai_status_report_privacy_safe_diagnostics(
    written_exam_fixture, settings
):
    exam, student, staff = written_exam_fixture
    _enable_ai(settings)
    admin = client_for(staff)
    resp = admin.get("/api/v1/operations/admin/written/exam-settings")
    assert resp.status_code == 200
    body = resp.json()
    assert body["credentials_ready"] is True
    assert body["ai_available"] is True
    assert "budget_today" in body
    assert "pending_counts" in body
    assert settings.WRITTEN_AI_API_TOKEN not in json.dumps(body)
    assert settings.WRITTEN_AI_ACCOUNT_ID not in json.dumps(body)

    out = StringIO()
    call_command("check_written_ai", status=True, stdout=out)
    status_report = json.loads(out.getvalue())
    assert status_report["credentials"]["credentials_ready"] is True
    assert settings.WRITTEN_AI_API_TOKEN not in out.getvalue()
    assert settings.WRITTEN_AI_ACCOUNT_ID not in out.getvalue()


def test_response_size_limit_is_strictly_enforced():
    oversized = b" " * (MAX_RESPONSE_BYTES + 1)
    with pytest.raises(InferenceError, match="^response_too_large$") as err:
        parse_provider_response(oversized)
    assert not err.value.retryable
    assert not err.value.auto_retry
