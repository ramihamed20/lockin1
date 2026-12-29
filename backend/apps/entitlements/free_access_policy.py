from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID

from django.conf import settings
from django.db import IntegrityError, models
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from apps.accounts.models import User
from apps.accounts.roles import is_subscription_exempt

from .free_access import free_access_ends_at
from .models import (
    FreeAccessConfig,
    FreeAccessEvent,
    FreePastExamRule,
    SubjectFreeAccessPolicy,
)
from .services import entitlement_decision

if TYPE_CHECKING:
    from apps.assessments.models import Quiz
    from apps.content.models import CatalogSubject, LearningObject
    from apps.questions.models import WrittenQuestion

# Actions that Free Access 1.0 NEVER unlocks on its own.
PAID_ONLY_ACTIONS = frozenset(
    {
        "download",
        "export",
        "ai_explain",
        "translation",
        "starmo",
        "study_plan",
        "intelligence",
    }
)

# Actions allowed on a free sheet for an unsubscribed student within academic scope.
FREE_SHEET_ACTIONS = frozenset(
    {
        "view",
        "workspace",
        "active_study",
        "annotations",
        "notes",
        "progress",
        "questions",
        "past_years",
        "practice",
        "answer_review",
        "written",
    }
)


@dataclass(frozen=True)
class ResourceAccessDecision:
    allowed: bool
    reason: str
    is_free_preview: bool = False
    access_tier: str = FreeAccessEvent.AccessTier.FREE
    entitlement_code: str = ""


def is_free_access_v1_enabled() -> bool:
    return bool(getattr(settings, "FREE_ACCESS_V1_ENABLED", False))


def _window_active(starts_at: datetime | None, ends_at: datetime | None, now: datetime) -> bool:
    if starts_at is not None and starts_at > now:
        return False
    return not (ends_at is not None and ends_at <= now)


def user_access_tier(user: User, at: datetime | None = None) -> str:
    """Classify the user's current access tier for analytics and UI."""

    current = at or timezone.now()
    if is_subscription_exempt(user):
        return FreeAccessEvent.AccessTier.PAID
    if free_access_ends_at(user, current) is not None:
        return FreeAccessEvent.AccessTier.FREE_WINDOW
    from apps.subscriptions.models import Subscription

    live_sub = (
        Subscription.objects.filter(
            account__primary_user=user,
            status__in=(
                Subscription.Status.TRIALING,
                Subscription.Status.ACTIVE,
                Subscription.Status.GRACE,
            ),
        )
        .order_by("-created_at")
        .first()
    )
    if live_sub is not None:
        if live_sub.status == Subscription.Status.TRIALING and (
            live_sub.trial_ends_at is None or live_sub.trial_ends_at > current
        ):
            return FreeAccessEvent.AccessTier.TRIAL
        if live_sub.status in (Subscription.Status.ACTIVE, Subscription.Status.GRACE):
            return FreeAccessEvent.AccessTier.PAID
    if (
        entitlement_decision(user=user, entitlement_code="content.premium", at=current).allowed
        or entitlement_decision(user=user, entitlement_code="questions.access", at=current).allowed
    ):
        return FreeAccessEvent.AccessTier.PAID
    return FreeAccessEvent.AccessTier.FREE


def has_full_study_access(user: User, at: datetime | None = None) -> bool:
    return entitlement_decision(user=user, entitlement_code="content.premium", at=at).allowed


def has_question_bank_access(user: User, at: datetime | None = None) -> bool:
    return (
        entitlement_decision(user=user, entitlement_code="content.premium", at=at).allowed
        or entitlement_decision(user=user, entitlement_code="questions.access", at=at).allowed
    )


def _published_sheets_by_subject_ids(subjects: list[CatalogSubject]) -> dict[UUID, list[UUID]]:
    """Batch-load published PDF sheet IDs per CatalogSubject in canonical content order."""

    from apps.content.models import LearningObject, LearningObjectVersion

    if not subjects:
        return {}
    node_to_subjects: dict[str, list[UUID]] = {}
    for subject in subjects:
        source_node = subject.source_node
        if source_node is not None:
            path = source_node.path.rstrip("/")
            node_to_subjects.setdefault(path, []).append(subject.id)

    if not node_to_subjects:
        return {subject.id: [] for subject in subjects}

    path_query = models.Q()
    for path in node_to_subjects:
        path_query |= models.Q(published_version__academic_node__path=path) | models.Q(
            published_version__academic_node__path__startswith=f"{path}/"
        )

    rows = (
        LearningObject.objects.filter(
            archived_at__isnull=True,
            published_version__isnull=False,
            published_version__content_type=LearningObjectVersion.ContentType.PDF,
        )
        .filter(path_query)
        .select_related("published_version__academic_node")
        .order_by("position", "published_version__title", "id")
        .values_list("id", "published_version__academic_node__path")
    )

    result: dict[UUID, list[UUID]] = {subject.id: [] for subject in subjects}
    sorted_paths = sorted(node_to_subjects.keys(), key=len, reverse=True)
    for lo_id, node_path in rows:
        for subj_path in sorted_paths:
            if node_path == subj_path or node_path.startswith(f"{subj_path}/"):
                for subj_id in node_to_subjects[subj_path]:
                    result[subj_id].append(lo_id)
                break
    return result


def resolve_free_sheet_ids_for_subjects(
    subjects: Iterable[CatalogSubject],
    *,
    at: datetime | None = None,
    ordered_sheets_by_subject: dict[UUID, list[UUID]] | None = None,
) -> dict[UUID, set[UUID]]:
    """Batch-resolve free LearningObject IDs for a collection of CatalogSubjects.

    Uses at most 3 queries total regardless of subject count (zero N+1 queries),
    or at most 2 queries when ``ordered_sheets_by_subject`` is supplied by the caller.
    """

    subject_list = list(subjects)
    if not subject_list:
        return {}
    if not is_free_access_v1_enabled():
        return {subject.id: set() for subject in subject_list}

    current = at or timezone.now()
    subject_ids = [subject.id for subject in subject_list]
    policies = {
        policy.subject_id: policy
        for policy in SubjectFreeAccessPolicy.objects.filter(
            subject_id__in=subject_ids
        ).prefetch_related("sheet_rules")
    }
    ordered_sheets = (
        ordered_sheets_by_subject
        if ordered_sheets_by_subject is not None
        else _published_sheets_by_subject_ids(subject_list)
    )

    resolved: dict[UUID, set[UUID]] = {}
    for subject in subject_list:
        published_ids = ordered_sheets.get(subject.id, [])
        published_set = set(published_ids)
        policy = policies.get(subject.id)

        if policy is None:
            # Default: Automatic mode — first published sheet is free.
            resolved[subject.id] = {published_ids[0]} if published_ids else set()
            continue

        if not policy.enabled or not _window_active(policy.starts_at, policy.ends_at, current):
            resolved[subject.id] = set()
            continue

        if policy.mode == SubjectFreeAccessPolicy.Mode.AUTOMATIC:
            resolved[subject.id] = {published_ids[0]} if published_ids else set()
        elif policy.mode == SubjectFreeAccessPolicy.Mode.MANUAL:
            chosen: set[UUID] = set()
            for rule in policy.sheet_rules.all():
                if rule.learning_object_id in published_set and _window_active(
                    rule.starts_at, rule.ends_at, current
                ):
                    chosen.add(rule.learning_object_id)
                    break
            resolved[subject.id] = chosen
        else:
            # MULTIPLE mode
            resolved[subject.id] = {
                rule.learning_object_id
                for rule in policy.sheet_rules.all()
                if rule.learning_object_id in published_set
                and _window_active(rule.starts_at, rule.ends_at, current)
            }
    return resolved


def resolve_free_past_exam_targets_for_subjects(
    subjects: Iterable[CatalogSubject],
    *,
    at: datetime | None = None,
) -> dict[UUID, dict[str, set[Any]]]:
    """Batch-resolve subject-level free past-year exam rules per CatalogSubject."""

    subject_list = list(subjects)

    def _empty() -> dict[str, set[Any]]:
        return {"learning_object_ids": set(), "quiz_ids": set(), "exam_labels": set()}

    if not subject_list:
        return {}
    if not is_free_access_v1_enabled():
        return {subject.id: _empty() for subject in subject_list}

    current = at or timezone.now()
    subject_ids = [subject.id for subject in subject_list]
    policies = {
        policy.subject_id: policy
        for policy in SubjectFreeAccessPolicy.objects.filter(
            subject_id__in=subject_ids
        ).prefetch_related("past_exam_rules")
    }

    result: dict[UUID, dict[str, set[Any]]] = {}
    for subject in subject_list:
        bucket = _empty()
        policy = policies.get(subject.id)
        if (
            policy is not None
            and policy.enabled
            and policy.past_years_enabled
            and _window_active(policy.starts_at, policy.ends_at, current)
        ):
            for rule in policy.past_exam_rules.all():
                if not _window_active(rule.starts_at, rule.ends_at, current):
                    continue
                if rule.learning_object_id:
                    bucket["learning_object_ids"].add(rule.learning_object_id)
                if rule.quiz_id:
                    bucket["quiz_ids"].add(rule.quiz_id)
                if rule.exam_label:
                    bucket["exam_labels"].add(rule.exam_label)
        result[subject.id] = bucket
    return result


def subject_for_learning_object(learning_object: LearningObject) -> CatalogSubject | None:
    """Resolve the CatalogSubject owning a published LearningObject via its academic node path."""

    from apps.content.models import CatalogSubject
    from apps.education.policies import ancestor_paths

    version = learning_object.published_version or learning_object.current_version
    if version is None or not version.academic_node_id:
        return None
    node_path = version.academic_node.path
    # Match the canonical slash-delimited paths stored by EducationNode.
    # Reuse the same ancestor logic as the independent academic scope check.
    candidate_paths = ancestor_paths(node_path)
    subjects = list(
        CatalogSubject.objects.select_related("source_node").filter(
            is_active=True,
            source_node__path__in=candidate_paths,
        )
    )
    if not subjects:
        return None
    subjects.sort(key=lambda s: len(s.source_node.path) if s.source_node else 0, reverse=True)
    return subjects[0]


def is_sheet_free(
    learning_object: LearningObject,
    *,
    subject: CatalogSubject | None = None,
    at: datetime | None = None,
) -> bool:
    """Authoritative check whether a single LearningObject is currently free."""

    if not is_free_access_v1_enabled():
        return False
    if learning_object.archived_at is not None or learning_object.published_version_id is None:
        return False
    resolved_subject = subject or subject_for_learning_object(learning_object)
    if resolved_subject is None:
        return False
    free_map = resolve_free_sheet_ids_for_subjects([resolved_subject], at=at)
    return learning_object.id in free_map.get(resolved_subject.id, set())


def is_past_exam_sheet_free(
    learning_object: LearningObject,
    *,
    subject: CatalogSubject | None = None,
    at: datetime | None = None,
) -> bool:
    """True if sheet past-years are free via free sheet or FreePastExamRule."""

    if not is_free_access_v1_enabled():
        return False
    resolved_subject = subject or subject_for_learning_object(learning_object)
    if resolved_subject is None:
        return False
    if is_sheet_free(learning_object, subject=resolved_subject, at=at):
        # Respect past_years_enabled toggle if policy exists.
        policy = SubjectFreeAccessPolicy.objects.filter(subject=resolved_subject).first()
        return bool(policy is None or policy.past_years_enabled)
    past_targets = resolve_free_past_exam_targets_for_subjects([resolved_subject], at=at)
    return learning_object.id in past_targets.get(resolved_subject.id, {}).get(
        "learning_object_ids", set()
    )


def can_access_sheet(
    *,
    user: User,
    learning_object: LearningObject,
    action: str = "view",
    subject: CatalogSubject | None = None,
    skip_scope_check: bool = False,
    at: datetime | None = None,
) -> ResourceAccessDecision:
    """Centralized resource-level access decision for a sheet."""

    current = at or timezone.now()
    if not user.is_active or user.status != User.Status.ACTIVE:
        return ResourceAccessDecision(allowed=False, reason="account_inactive")

    if not skip_scope_check:
        from apps.content.policies import can_view_learning_object

        if not can_view_learning_object(user=user, learning_object=learning_object):
            return ResourceAccessDecision(allowed=False, reason="academic_scope_denied")

    tier = user_access_tier(user, at=current)

    # Paid-only actions NEVER bypass via Free Access.
    if action in PAID_ONLY_ACTIONS:
        code = "files.download" if action in {"download", "export"} else "content.premium"
        decision = entitlement_decision(user=user, entitlement_code=code, at=current)
        if decision.allowed:
            return ResourceAccessDecision(
                allowed=True,
                reason=decision.reason,
                is_free_preview=False,
                access_tier=tier,
                entitlement_code=code,
            )
        return ResourceAccessDecision(
            allowed=False,
            reason="subscription_required",
            is_free_preview=False,
            access_tier=tier,
            entitlement_code=code,
        )

    # Check standard entitlements first.
    required_code = (
        "focus.workspace"
        if action in {"workspace", "active_study", "annotations"}
        else "content.premium"
    )
    decision = entitlement_decision(user=user, entitlement_code=required_code, at=current)
    if decision.allowed:
        return ResourceAccessDecision(
            allowed=True,
            reason=decision.reason,
            is_free_preview=False,
            access_tier=tier,
            entitlement_code=required_code,
        )
    if action in {"questions", "past_years", "practice", "answer_review", "written"}:
        q_decision = entitlement_decision(
            user=user, entitlement_code="questions.access", at=current
        )
        if q_decision.allowed:
            return ResourceAccessDecision(
                allowed=True,
                reason=q_decision.reason,
                is_free_preview=False,
                access_tier=tier,
                entitlement_code="questions.access",
            )

    # Resource-level Free Access 1.0 check.
    if action in FREE_SHEET_ACTIONS and is_free_access_v1_enabled():
        is_free = (
            is_past_exam_sheet_free(learning_object, subject=subject, at=current)
            if action == "past_years"
            else is_sheet_free(learning_object, subject=subject, at=current)
        )
        if is_free:
            return ResourceAccessDecision(
                allowed=True,
                reason="free_access_sheet",
                is_free_preview=True,
                access_tier=FreeAccessEvent.AccessTier.FREE,
                entitlement_code="free.sheet",
            )

    return ResourceAccessDecision(
        allowed=False,
        reason="subscription_required",
        is_free_preview=False,
        access_tier=tier,
        entitlement_code=required_code,
    )


def require_sheet_access(
    *,
    user: User,
    learning_object: LearningObject,
    action: str = "view",
    subject: CatalogSubject | None = None,
    skip_scope_check: bool = False,
) -> ResourceAccessDecision:
    decision = can_access_sheet(
        user=user,
        learning_object=learning_object,
        action=action,
        subject=subject,
        skip_scope_check=skip_scope_check,
    )
    if not decision.allowed:
        if decision.reason == "subscription_required":
            resolved_subject = subject or subject_for_learning_object(learning_object)
            record_free_access_event(
                event_type=FreeAccessEvent.EventType.LOCKED_ATTEMPT,
                user=user,
                subject=resolved_subject,
                learning_object=learning_object,
                dedupe_key=f"locked:{user.id}:{learning_object.id}:{action}:{timezone.now().strftime('%Y%m%d%H')}",
                metadata={"action": action},
            )
        denied_detail: Any = {
            "message": "An active Lock-in subscription is required for this study resource.",
            "code": decision.reason,
            "entitlement": decision.entitlement_code or "content.premium",
            "locked": True,
        }
        raise PermissionDenied(detail=denied_detail)
    return decision


def can_access_written_question(
    *,
    user: User,
    written_question: WrittenQuestion,
    at: datetime | None = None,
) -> ResourceAccessDecision:
    """Resource-level access check for a WrittenQuestion."""

    current = at or timezone.now()
    if not user.is_active or user.status != User.Status.ACTIVE:
        return ResourceAccessDecision(allowed=False, reason="account_inactive")
    tier = user_access_tier(user, at=current)
    if has_question_bank_access(user, at=current):
        return ResourceAccessDecision(allowed=True, reason="granted", access_tier=tier)
    if not is_free_access_v1_enabled():
        return ResourceAccessDecision(
            allowed=False, reason="subscription_required", access_tier=tier
        )
    if written_question.source_learning_object is not None:
        if is_sheet_free(
            written_question.source_learning_object,
            subject=written_question.subject,
            at=current,
        ):
            return ResourceAccessDecision(
                allowed=True,
                reason="free_access_sheet",
                is_free_preview=True,
                access_tier=FreeAccessEvent.AccessTier.FREE,
            )
        return ResourceAccessDecision(
            allowed=False, reason="subscription_required", access_tier=tier
        )
    # Subject-level written question (no sheet linked): allowed when subject has free access.
    free_map = resolve_free_sheet_ids_for_subjects([written_question.subject], at=current)
    if free_map.get(written_question.subject_id):
        return ResourceAccessDecision(
            allowed=True,
            reason="free_access_subject_written",
            is_free_preview=True,
            access_tier=FreeAccessEvent.AccessTier.FREE,
        )
    return ResourceAccessDecision(allowed=False, reason="subscription_required", access_tier=tier)


def can_access_quiz(
    *, user: User, quiz: Quiz, at: datetime | None = None
) -> ResourceAccessDecision:
    """Resource-level access check for a subject-level Quiz / past-year exam."""

    current = at or timezone.now()
    if not user.is_active or user.status != User.Status.ACTIVE:
        return ResourceAccessDecision(allowed=False, reason="account_inactive")
    tier = user_access_tier(user, at=current)
    if has_question_bank_access(user, at=current):
        return ResourceAccessDecision(allowed=True, reason="granted", access_tier=tier)
    if not is_free_access_v1_enabled():
        return ResourceAccessDecision(
            allowed=False, reason="subscription_required", access_tier=tier
        )
    rules = FreePastExamRule.objects.select_related("policy").filter(
        quiz=quiz,
        policy__enabled=True,
        policy__past_years_enabled=True,
    )
    for rule in rules:
        if _window_active(rule.policy.starts_at, rule.policy.ends_at, current) and _window_active(
            rule.starts_at, rule.ends_at, current
        ):
            return ResourceAccessDecision(
                allowed=True,
                reason="free_access_past_exam",
                is_free_preview=True,
                access_tier=FreeAccessEvent.AccessTier.FREE,
            )
    return ResourceAccessDecision(allowed=False, reason="subscription_required", access_tier=tier)


def get_free_access_config() -> FreeAccessConfig:
    config, _ = FreeAccessConfig.objects.get_or_create(
        id=1,
        defaults={
            "written_ai_enabled": True,
            "written_ai_per_user_daily_limit": getattr(
                settings, "FREE_ACCESS_WRITTEN_AI_DAILY_LIMIT", 10
            ),
            "written_ai_global_daily_limit": getattr(
                settings, "FREE_ACCESS_WRITTEN_AI_GLOBAL_DAILY_LIMIT", 500
            ),
            "written_ai_cost_millicents_per_call": 150,
        },
    )
    return config


def check_free_written_ai_budget(user: User, at: datetime | None = None) -> tuple[bool, str, int]:
    """Check admin-configurable per-user and global daily AI grading budget for free users."""

    current = at or timezone.now()
    config = get_free_access_config()
    if not config.written_ai_enabled:
        return False, "free_written_ai_disabled", 0
    day_start = current.replace(hour=0, minute=0, second=0, microsecond=0)
    user_used = FreeAccessEvent.objects.filter(
        event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
        user=user,
        created_at__gte=day_start,
    ).count()
    if user_used >= config.written_ai_per_user_daily_limit:
        return False, "free_written_ai_user_limit", 0
    global_used = FreeAccessEvent.objects.filter(
        event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
        created_at__gte=day_start,
    ).count()
    if global_used >= config.written_ai_global_daily_limit:
        return False, "free_written_ai_global_budget", 0
    return True, "allowed", config.written_ai_cost_millicents_per_call


def reserve_free_written_ai_call(
    *,
    user: User,
    subject: CatalogSubject | None = None,
    learning_object: LearningObject | None = None,
    dedupe_key: str = "",
    metadata: dict[str, Any] | None = None,
    at: datetime | None = None,
) -> tuple[bool, str, int]:
    """Atomically reserve one free-user written AI call under a PostgreSQL row lock.

    Locks the singleton FreeAccessConfig row via select_for_update() so concurrent
    requests across users cannot exceed the per-user or global daily AI budget.
    """

    from django.db import transaction

    current = at or timezone.now()
    get_free_access_config()
    with transaction.atomic():
        config = FreeAccessConfig.objects.select_for_update().get(id=1)
        if not config.written_ai_enabled:
            return False, "free_written_ai_disabled", 0
        if (
            dedupe_key
            and FreeAccessEvent.objects.filter(
                event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
                dedupe_key=dedupe_key,
            ).exists()
        ):
            return False, "duplicate_request", 0
        day_start = current.replace(hour=0, minute=0, second=0, microsecond=0)
        user_used = FreeAccessEvent.objects.filter(
            event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
            user=user,
            created_at__gte=day_start,
        ).count()
        if user_used >= config.written_ai_per_user_daily_limit:
            return False, "free_written_ai_user_limit", 0
        global_used = FreeAccessEvent.objects.filter(
            event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
            created_at__gte=day_start,
        ).count()
        if global_used >= config.written_ai_global_daily_limit:
            return False, "free_written_ai_global_budget", 0
        cost = config.written_ai_cost_millicents_per_call
        try:
            FreeAccessEvent.objects.create(
                event_type=FreeAccessEvent.EventType.WRITTEN_AI_GRADED,
                user=user,
                subject=subject,
                learning_object=learning_object,
                access_tier=FreeAccessEvent.AccessTier.FREE,
                dedupe_key=dedupe_key,
                cost_millicents=cost,
                metadata=metadata or {},
            )
        except IntegrityError:
            return False, "duplicate_request", 0
        return True, "allowed", cost


def record_free_access_event(
    *,
    event_type: str,
    user: User,
    subject: CatalogSubject | None = None,
    learning_object: LearningObject | None = None,
    dedupe_key: str = "",
    cost_millicents: int = 0,
    metadata: dict[str, Any] | None = None,
    access_tier: str | None = None,
) -> FreeAccessEvent | None:
    """Idempotently record a real Free Access analytics event (deduped when dedupe_key is set)."""

    tier = access_tier or user_access_tier(user)
    if dedupe_key:
        existing = FreeAccessEvent.objects.filter(
            event_type=event_type, dedupe_key=dedupe_key
        ).first()
        if existing is not None:
            return existing
    try:
        return FreeAccessEvent.objects.create(
            event_type=event_type,
            user=user,
            subject=subject,
            learning_object=learning_object,
            access_tier=tier,
            dedupe_key=dedupe_key,
            cost_millicents=cost_millicents,
            metadata=metadata or {},
        )
    except IntegrityError:
        if dedupe_key:
            return FreeAccessEvent.objects.filter(
                event_type=event_type, dedupe_key=dedupe_key
            ).first()
        return None
