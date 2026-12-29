"""PostgreSQL concurrency and failure-recovery tests for durable WrittenAttempt grading."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import patch

import pytest
from django.utils import timezone

from apps.accounts.tests.helpers import create_user
from apps.content.models import CatalogSubject
from apps.education.models import AcademicProgram, StudentCohort
from apps.education.tests.helpers import create_admin, published_path
from apps.questions.models import WrittenAttempt, WrittenQuestion
from apps.questions.written_attempt_worker import (
    MAX_RETRIES,
    claim_next_written_attempt,
    complete_claimed_written_attempt,
    fail_claimed_written_attempt,
    grade_pending_written_attempts,
)
from apps.questions.written_grading import ProviderUnavailable

pytestmark = pytest.mark.django_db


def _make_processing_attempt(*, email: str = "written-conc@example.com") -> WrittenAttempt:
    admin = create_admin()
    _, subject_node, _ = published_path(admin=admin)
    program, _ = AcademicProgram.objects.get_or_create(
        code="written-conc-program",
        defaults={"name_en": "Dentistry", "name_ar": "طب الأسنان"},
    )
    cohort, _ = StudentCohort.objects.get_or_create(
        program=program,
        code="written-conc-year",
        defaults={"name_en": "Year 2", "name_ar": "السنة الثانية"},
    )
    subject, _ = CatalogSubject.objects.get_or_create(
        material_slug=f"mat-{subject_node.id}",
        defaults={
            "title": "Anatomy",
            "slug": f"anatomy-{subject_node.id}",
            "source_node": subject_node,
            "cohort": cohort,
            "is_active": True,
        },
    )
    rubric = [{"concept": "Radius", "weight": 100, "phrases": ["radius"]}]
    question = WrittenQuestion.objects.create(
        subject=subject,
        kind="explain",
        prompt="Name the lateral forearm bone.",
        reference_answer="Radius.",
        rubric=rubric,
        is_published=True,
        created_by=admin,
    )
    user = create_user(email=email, with_trial=True)
    return WrittenAttempt.objects.create(
        question=question,
        user=user,
        answer="The lateral bone is the radius.",
        snapshot={"prompt": question.prompt, "kind": "explain", "rubric": rubric},
        verdicts=["uncertain"],
        score_tenths=0,
        status="processing",
        ai_reserved=True,
    )


def test_two_workers_cannot_claim_same_processing_attempt_concurrently() -> None:
    attempt = _make_processing_attempt(email="dual-claim@example.com")
    now = timezone.now()

    claim_a = claim_next_written_attempt(now=now, lease_seconds=90)
    assert claim_a is not None
    assert claim_a.attempt_id == attempt.pk

    # Second worker arriving before lease expiry must get None (no double AI call).
    claim_b = claim_next_written_attempt(now=now + timedelta(seconds=30), lease_seconds=90)
    assert claim_b is None


def test_crashed_worker_lease_expiry_allows_recovery_and_fences_stale_worker() -> None:
    attempt = _make_processing_attempt(email="stale-fence@example.com")
    t0 = timezone.now()

    stale_claim = claim_next_written_attempt(now=t0, lease_seconds=60)
    assert stale_claim is not None

    # Worker A stalls past lease expiry; Worker B safely claims and completes.
    fresh_claim = claim_next_written_attempt(now=t0 + timedelta(seconds=61), lease_seconds=60)
    assert fresh_claim is not None
    assert fresh_claim.claim_token != stale_claim.claim_token

    assert complete_claimed_written_attempt(claim=fresh_claim, verdicts=["supported"]) is True
    attempt.refresh_from_db()
    assert attempt.status == "final"
    assert attempt.score_tenths == 100

    # Stale Worker A wakes up and attempts to overwrite with "missing": fenced out!
    assert complete_claimed_written_attempt(claim=stale_claim, verdicts=["missing"]) is False
    attempt.refresh_from_db()
    assert attempt.status == "final"
    assert attempt.verdicts == ["supported"]
    assert attempt.score_tenths == 100


def test_provider_unavailable_uses_bounded_retries_then_falls_back_to_review() -> None:
    attempt = _make_processing_attempt(email="retry-exhaust@example.com")
    t = timezone.now()

    for expected_retry in range(1, MAX_RETRIES):
        claim = claim_next_written_attempt(now=t, lease_seconds=60)
        assert claim is not None
        assert fail_claimed_written_attempt(claim=claim, now=t) is True
        attempt.refresh_from_db()
        assert attempt.status == "processing"
        assert attempt.retry_count == expected_retry
        assert attempt.next_attempt_at is not None
        assert attempt.next_attempt_at > t
        # Not eligible before backoff expires
        assert claim_next_written_attempt(now=t + timedelta(seconds=1)) is None
        t = attempt.next_attempt_at + timedelta(seconds=1)

    # Final failure exhausts retries and transitions safely to terminal manual review.
    final_claim = claim_next_written_attempt(now=t, lease_seconds=60)
    assert final_claim is not None
    assert fail_claimed_written_attempt(claim=final_claim, now=t) is True
    attempt.refresh_from_db()
    assert attempt.status == "review"
    assert attempt.retry_count == MAX_RETRIES
    assert attempt.claim_token is None


def test_suspended_user_transitions_to_review_without_calling_ai_provider() -> None:
    attempt = _make_processing_attempt(email="suspended-written@example.com")
    attempt.user.status = attempt.user.Status.SUSPENDED
    attempt.user.save(update_fields=["status", "is_active"])
    attempt.user.refresh_from_db()
    assert attempt.user.status == attempt.user.Status.SUSPENDED
    assert not attempt.user.is_active

    with patch("apps.questions.written_attempt_worker.classify") as mock_classify:
        graded = grade_pending_written_attempts(limit=5, min_age_seconds=0)
        assert graded == 0
        mock_classify.assert_not_called()

    attempt.refresh_from_db()
    assert attempt.status == "review"


def test_grade_pending_handles_provider_unavailable_without_crashing() -> None:
    attempt = _make_processing_attempt(email="provider-down@example.com")
    with patch("apps.questions.written_attempt_worker.classify", side_effect=ProviderUnavailable()):
        graded = grade_pending_written_attempts(limit=5, min_age_seconds=0)
        assert graded == 0

    attempt.refresh_from_db()
    assert attempt.status == "processing"
    assert attempt.retry_count == 1
    assert attempt.next_attempt_at is not None
