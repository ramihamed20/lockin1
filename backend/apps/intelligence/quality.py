"""WP-02B Foundational Content Quality, Quarantine & Evidence Invalidation services.

Defective questions/items MUST never reduce student mastery:
- `is_target_quarantined()` excludes quarantined targets during event projection.
- `quarantine_quality_flag()` atomically sets `quarantined_from_personalization=True`,
  invalidates matching `LearningEvidence(is_valid=False)`, emits `evidence_invalidated`
  audit events for affected users, and deterministically recomputes `LearnerConceptState`.
- Integrates directly with existing `assessments.QuestionIssueReport`.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import User
from apps.assessments.models import QuestionIssueReport
from apps.audit.models import AuditRecord

from .flags import is_flag_enabled
from .models import (
    ContentQualityFlag,
    LearnerConceptState,
    LearningEvidence,
)


def is_target_quarantined(
    *,
    target_type: str | None = None,
    target_id: str | None = None,
    content_version_id: UUID | None = None,
) -> bool:
    """Return True if an active quarantine flag covers this target or content_version."""
    if not is_flag_enabled("content_quality_quarantine"):
        return False
    query = Q()
    has_filter = False
    if target_type and target_id:
        query |= Q(target_type=target_type, target_id=str(target_id))
        has_filter = True
    if content_version_id is not None:
        query |= Q(content_version_id=content_version_id)
        has_filter = True
    if not has_filter:
        return False
    return ContentQualityFlag.objects.filter(
        query,
        quarantined_from_personalization=True,
        status=ContentQualityFlag.Status.QUARANTINED,
    ).exists()


@transaction.atomic
def create_quality_flag(
    *,
    actor: User | None,
    target_type: str,
    target_id: str,
    severity: str = ContentQualityFlag.Severity.HIGH,
    reason_code: str = ContentQualityFlag.ReasonCode.FAULTY_ANSWER_KEY,
    notes: str = "",
    content_version_id: UUID | None = None,
    linked_issue_report: QuestionIssueReport | None = None,
) -> ContentQualityFlag:
    if target_type not in ContentQualityFlag.TargetType.values:
        raise ValidationError({"target_type": ["Invalid quality flag target type."]})
    if severity not in ContentQualityFlag.Severity.values:
        raise ValidationError({"severity": ["Invalid severity."]})
    if reason_code not in ContentQualityFlag.ReasonCode.values:
        raise ValidationError({"reason_code": ["Invalid reason code."]})
    return ContentQualityFlag.objects.create(
        target_type=target_type,
        target_id=str(target_id).strip(),
        content_version_id=content_version_id,
        severity=severity,
        reason_code=reason_code,
        notes=notes.strip(),
        quarantined_from_personalization=False,
        linked_issue_report=linked_issue_report,
        status=ContentQualityFlag.Status.OPEN,
        created_by=actor,
    )


def maybe_flag_from_question_issue_report(report: QuestionIssueReport) -> ContentQualityFlag | None:
    """Hook called when a student submits a QuestionIssueReport (no-op if flag disabled)."""
    if not is_flag_enabled("content_quality_quarantine"):
        return None
    category_map: dict[str, tuple[str, str]] = {
        str(QuestionIssueReport.Category.ANSWER_KEY): (
            ContentQualityFlag.ReasonCode.FAULTY_ANSWER_KEY,
            ContentQualityFlag.Severity.HIGH,
        ),
        str(QuestionIssueReport.Category.AMBIGUOUS): (
            ContentQualityFlag.ReasonCode.AMBIGUOUS_WORDING,
            ContentQualityFlag.Severity.MEDIUM,
        ),
        str(QuestionIssueReport.Category.OUTDATED): (
            ContentQualityFlag.ReasonCode.OUTDATED_SCIENCE,
            ContentQualityFlag.Severity.HIGH,
        ),
        str(QuestionIssueReport.Category.EXPLANATION): (
            ContentQualityFlag.ReasonCode.WRONG_EXPLANATION,
            ContentQualityFlag.Severity.MEDIUM,
        ),
    }
    reason_code, severity = category_map.get(
        str(report.category),
        (ContentQualityFlag.ReasonCode.OTHER, ContentQualityFlag.Severity.LOW),
    )
    qv_id = getattr(report.attempt_question, "question_version_id", None)
    target_id = str(qv_id or report.attempt_question_id)
    return ContentQualityFlag.objects.create(
        target_type=ContentQualityFlag.TargetType.QUESTION_VERSION,
        target_id=target_id,
        content_version_id=qv_id,
        severity=severity,
        reason_code=reason_code,
        notes=report.details[:500],
        quarantined_from_personalization=False,
        linked_issue_report=report,
        status=ContentQualityFlag.Status.OPEN,
        created_by=report.reporter,
    )


@transaction.atomic
def invalidate_evidence_for_flag(
    *,
    flag: ContentQualityFlag,
    reason: str,
) -> dict[str, int]:
    """Invalidate matching LearningEvidence and recompute affected memory states."""
    from .outbox import recompute_concept_state

    ev_query = Q()
    has_filter = False
    if flag.content_version_id is not None:
        ev_query |= Q(content_version_id=flag.content_version_id)
        has_filter = True
    if flag.target_id:
        ev_query |= Q(item_key=flag.target_id) | Q(item_key__endswith=f":{flag.target_id}")
        has_filter = True
    if not has_filter:
        return {"invalidated_evidences": 0, "recomputed_states": 0}

    affected_qs = LearningEvidence.objects.filter(ev_query, is_valid=True)
    affected_pairs = list(affected_qs.values_list("user_id", "concept_id").distinct())
    now = timezone.now()
    invalidated = affected_qs.update(
        is_valid=False,
        invalidated_reason=reason[:120],
        invalidated_at=now,
    )

    recomputed = 0
    for uid, cid in affected_pairs:
        recompute_concept_state(user_id=uid, concept_id=cid, now=now)
        recomputed += 1

    return {
        "invalidated_evidences": invalidated,
        "recomputed_states": recomputed,
    }


@transaction.atomic
def quarantine_quality_flag(
    *,
    actor: User,
    flag_id: UUID,
    notes: str = "",
) -> dict[str, Any]:
    """Quarantine a defective item and immediately invalidate/recompute affected student memory."""
    flag = ContentQualityFlag.objects.select_for_update().get(pk=flag_id)
    now = timezone.now()
    flag.status = ContentQualityFlag.Status.QUARANTINED
    flag.quarantined_from_personalization = True
    flag.reviewed_by = actor
    flag.reviewed_at = now
    if notes.strip():
        flag.notes = notes.strip()
    flag.save(
        update_fields=[
            "status",
            "quarantined_from_personalization",
            "reviewed_by",
            "reviewed_at",
            "notes",
            "updated_at",
        ]
    )

    impact = invalidate_evidence_for_flag(
        flag=flag,
        reason=f"quality_quarantine:{flag.reason_code}:{flag.pk}",
    )

    AuditRecord.objects.create(
        actor=actor,
        action="intelligence.content_quality.quarantined",
        target_type=flag.target_type,
        target_id=flag.target_id,
        metadata={
            "flag_id": str(flag.pk),
            "severity": flag.severity,
            "reason_code": flag.reason_code,
            **impact,
        },
    )
    return {
        "flag_id": str(flag.pk),
        "status": flag.status,
        "quarantined_from_personalization": flag.quarantined_from_personalization,
        **impact,
    }


@transaction.atomic
def resolve_quality_flag(
    *,
    actor: User,
    flag_id: UUID,
    resolved_new_version_id: UUID | None = None,
    notes: str = "",
) -> dict[str, Any]:
    """Mark a defect fixed while keeping faulty historical evidence invalid."""
    flag = ContentQualityFlag.objects.select_for_update().get(pk=flag_id)
    now = timezone.now()
    was_quarantined = flag.quarantined_from_personalization
    flag.status = ContentQualityFlag.Status.FIXED
    # Keep faulty version quarantined unless replaced by a new version.
    flag.quarantined_from_personalization = bool(
        was_quarantined and resolved_new_version_id is None
    )
    flag.resolved_new_version_id = resolved_new_version_id
    flag.reviewed_by = actor
    flag.reviewed_at = now
    if notes.strip():
        flag.notes = notes.strip()
    flag.save()

    impact = invalidate_evidence_for_flag(
        flag=flag,
        reason=f"quality_fixed:{flag.reason_code}:{flag.pk}",
    )
    if flag.linked_issue_report_id is not None:
        QuestionIssueReport.objects.filter(pk=flag.linked_issue_report_id).update(
            status=QuestionIssueReport.Status.RESOLVED
        )

    AuditRecord.objects.create(
        actor=actor,
        action="intelligence.content_quality.fixed",
        target_type=flag.target_type,
        target_id=flag.target_id,
        metadata={
            "flag_id": str(flag.pk),
            "resolved_new_version_id": str(resolved_new_version_id)
            if resolved_new_version_id
            else None,
            **impact,
        },
    )
    return {
        "flag_id": str(flag.pk),
        "status": flag.status,
        "resolved_new_version_id": str(resolved_new_version_id)
        if resolved_new_version_id
        else None,
        **impact,
    }


@transaction.atomic
def dismiss_quality_flag(
    *,
    actor: User,
    flag_id: UUID,
    notes: str = "",
) -> dict[str, Any]:
    """Dismiss a false-positive flag, lifting quarantine and restoring its invalidated evidence."""
    from .outbox import recompute_concept_state

    flag = ContentQualityFlag.objects.select_for_update().get(pk=flag_id)
    now = timezone.now()
    flag.status = ContentQualityFlag.Status.DISMISSED
    flag.quarantined_from_personalization = False
    flag.reviewed_by = actor
    flag.reviewed_at = now
    if notes.strip():
        flag.notes = notes.strip()
    flag.save()

    # Restore ONLY evidences invalidated specifically by this flag id.
    marker = f":{flag.pk}"
    restored_qs = LearningEvidence.objects.filter(
        is_valid=False,
        invalidated_reason__endswith=marker,
    )
    affected_pairs = list(restored_qs.values_list("user_id", "concept_id").distinct())
    restored_count = restored_qs.update(
        is_valid=True,
        invalidated_reason="",
        invalidated_at=None,
    )
    recomputed = 0
    for uid, cid in affected_pairs:
        recompute_concept_state(user_id=uid, concept_id=cid, now=now)
        recomputed += 1

    if flag.linked_issue_report_id is not None:
        QuestionIssueReport.objects.filter(pk=flag.linked_issue_report_id).update(
            status=QuestionIssueReport.Status.DISMISSED
        )

    return {
        "flag_id": str(flag.pk),
        "status": flag.status,
        "restored_evidences": restored_count,
        "recomputed_states": recomputed,
    }


def rebuild_all_user_concept_states(*, user_id: UUID) -> int:
    """Deterministically rebuild every LearnerConceptState for a user from LearningEvidence."""
    from .outbox import recompute_concept_state

    now = timezone.now()
    concept_ids = set(
        LearningEvidence.objects.filter(user_id=user_id).values_list("concept_id", flat=True)
    ) | set(
        LearnerConceptState.objects.filter(user_id=user_id).values_list("concept_id", flat=True)
    )
    count = 0
    for cid in concept_ids:
        recompute_concept_state(user_id=user_id, concept_id=cid, now=now)
        count += 1
    return count
