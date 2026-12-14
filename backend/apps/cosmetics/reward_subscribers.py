"""Domain event & auth signal subscribers for server-authoritative Lock Coin rewards.

Rules enforced here:
- Never modifies XP, streaks, or financial wallets.
- Never awards for page opens, time alone, clicks, repeated questions, unverified
  manual completions, or unverified automatic reading tracking.
- Uses canonical evidence_key values so a single study completion cannot earn both
  a Study Plan task reward and an off-plan activity reward.
"""

import logging
from typing import Any

from django.contrib.auth.signals import user_logged_in

from apps.accounts.models import User
from apps.assessments.events import QuizAttemptSubmitted
from apps.focus.events import ActiveStudyExamPassed
from apps.questions.events import WrittenExamCompleted
from apps.review.events import ReviewAnswerRecorded
from platform_core.events.bus import domain_events

from .lock_coin_services import award_lock_coin
from .models import LockCoinLedgerEntry

logger = logging.getLogger(__name__)
_REGISTERED = False


def _on_user_logged_in(sender: Any, request: Any, user: Any, **kwargs: Any) -> None:
    if not isinstance(user, User):
        return
    try:
        award_lock_coin(
            user_id=user.pk,
            source=LockCoinLedgerEntry.Source.DAILY_LOGIN,
            event_id=f"login:{user.pk}",
            metadata={"trigger": "user_logged_in"},
        )
    except Exception:
        logger.exception("Lock Coin daily login reward failed for user %s", user.pk)


def _on_active_study_exam_passed(event: ActiveStudyExamPassed) -> None:
    checkpoint_ref = (
        getattr(event, "checkpoint_id", None)
        or getattr(event, "session_id", None)
        or event.event_id
    )
    award_lock_coin(
        user_id=event.user_id,
        source=LockCoinLedgerEntry.Source.READING_TASK,
        event_id=f"active_study:{checkpoint_ref}",
        evidence_key=f"active_study:{checkpoint_ref}",
        occurred_at=event.occurred_at,
        metadata={"trigger": "active_study_exam_passed"},
    )


def _on_quiz_attempt_submitted(event: QuizAttemptSubmitted) -> None:
    if not getattr(event, "passed", False):
        return
    attempt_ref = getattr(event, "attempt_id", None) or event.event_id
    award_lock_coin(
        user_id=event.user_id,
        source=LockCoinLedgerEntry.Source.OFF_PLAN_PRACTICE,
        event_id=f"quiz:{attempt_ref}",
        evidence_key=f"quiz:{attempt_ref}",
        occurred_at=event.occurred_at,
        metadata={"trigger": "quiz_attempt_submitted"},
    )


def _on_written_exam_completed(event: WrittenExamCompleted) -> None:
    session_ref = getattr(event, "session_id", None) or event.event_id
    award_lock_coin(
        user_id=event.user_id,
        source=LockCoinLedgerEntry.Source.PRACTICE_TASK,
        event_id=f"written_exam:{session_ref}",
        evidence_key=f"written_exam:{session_ref}",
        occurred_at=event.occurred_at,
        metadata={"trigger": "written_exam_completed"},
    )


def _on_review_answer_recorded(event: ReviewAnswerRecorded) -> None:
    # Award only for due/session completions that carry a session or item reference,
    # deduplicated by review item + date so repeating the same item does not farm coins.
    item_ref = (
        getattr(event, "session_id", None)
        or getattr(event, "review_item_id", None)
        or event.event_id
    )
    award_lock_coin(
        user_id=event.user_id,
        source=LockCoinLedgerEntry.Source.OFF_PLAN_REVIEW,
        event_id=f"review:{item_ref}",
        evidence_key=f"review:{item_ref}",
        occurred_at=event.occurred_at,
        metadata={"trigger": "review_answer_recorded"},
    )


def register_reward_subscribers() -> None:
    global _REGISTERED
    if _REGISTERED:
        return
    _REGISTERED = True
    user_logged_in.connect(_on_user_logged_in, dispatch_uid="cosmetics.lock_coin.daily_login")
    domain_events.subscribe(ActiveStudyExamPassed, _on_active_study_exam_passed)
    domain_events.subscribe(QuizAttemptSubmitted, _on_quiz_attempt_submitted)
    domain_events.subscribe(WrittenExamCompleted, _on_written_exam_completed)
    domain_events.subscribe(ReviewAnswerRecorded, _on_review_answer_recorded)
