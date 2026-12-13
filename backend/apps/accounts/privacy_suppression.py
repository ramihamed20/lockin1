"""Durable privacy suppression helpers preventing memory/data resurrection.

Every learning-memory reset and account erasure increments `User.memory_epoch`
and appends a `PrivacySuppressionRecord` keyed only by opaque `subject_user_id`
(zero PII, no FK to personal rows). After a backup restore or PITR gap,
`apply_privacy_suppression_records()` re-applies any suppression whose
`min_memory_epoch` exceeds the restored row's epoch.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from django.db import transaction
from django.utils import timezone

from .models import PrivacySuppressionRecord, User


@transaction.atomic
def record_privacy_suppression(
    *,
    user: User,
    action: str,
    reason: str = "",
) -> PrivacySuppressionRecord:
    locked = User.objects.select_for_update().get(pk=user.pk)
    locked.memory_epoch = int(locked.memory_epoch) + 1
    locked.save(update_fields=["memory_epoch", "updated_at"])
    user.memory_epoch = locked.memory_epoch
    record = PrivacySuppressionRecord.objects.create(
        subject_user_id=locked.pk,
        action=action,
        min_memory_epoch=locked.memory_epoch,
        effective_at=timezone.now(),
        reason=reason[:120],
    )

    from django.apps import apps as django_apps

    if django_apps.is_installed("apps.intelligence"):
        from apps.intelligence.suppression_ledger import (
            persist_suppression_record_durably,
            write_durable_suppression_intent,
        )

        # Phase 1 (Pre-Commit WAL Intent): fsync to independent external storage BEFORE
        # PostgreSQL commits, closing the crash window between DB commit and on_commit ACK.
        write_durable_suppression_intent(record)

        def _persist_external() -> None:
            persist_suppression_record_durably(record)

        transaction.on_commit(_persist_external)
    return record


@transaction.atomic
def apply_privacy_suppression_records(
    records: Iterable[PrivacySuppressionRecord] | None = None,
) -> dict[str, int]:
    """Re-apply durable suppression records after backup restoration to prevent resurrection."""
    from apps.study_plans.v3_models import StudentLearningProfile

    rows = (
        list(records)
        if records is not None
        else list(PrivacySuppressionRecord.objects.all().order_by("effective_at", "created_at"))
    )
    users_updated = 0
    profiles_reset = 0
    accounts_suppressed = 0
    seen_max_epoch: dict[UUID, int] = {}
    erased_users: set[UUID] = set()

    for rec in rows:
        prev = seen_max_epoch.get(rec.subject_user_id, 0)
        if rec.min_memory_epoch > prev:
            seen_max_epoch[rec.subject_user_id] = rec.min_memory_epoch
        if rec.action == PrivacySuppressionRecord.Action.ACCOUNT_ERASURE:
            erased_users.add(rec.subject_user_id)

    now = timezone.now()
    for uid, target_epoch in seen_max_epoch.items():
        user = User.objects.select_for_update().filter(pk=uid).first()
        if user is None:
            continue
        needs_epoch_bump = int(user.memory_epoch) < target_epoch
        needs_erasure_reapply = uid in erased_users and (
            user.is_active or user.status != User.Status.DELETED
        )
        if not needs_epoch_bump and not needs_erasure_reapply:
            continue

        if needs_epoch_bump:
            user.memory_epoch = target_epoch
            users_updated += 1
        if needs_erasure_reapply:
            user.is_active = False
            user.status = User.Status.DELETED
            user.full_name = ""
            user.username = None
            user.set_unusable_password()
            accounts_suppressed += 1
        user.save(
            update_fields=[
                "memory_epoch",
                "is_active",
                "status",
                "full_name",
                "username",
                "password",
                "updated_at",
            ]
        )

        updated = StudentLearningProfile.objects.filter(user_id=uid).update(
            u_reading=1.0,
            u_practice=1.0,
            u_confidence=0.15,
            sample_counts={},
            study_hour_profile={},
            personal_sheet_difficulty={},
            last_ai_input_fingerprint="",
            privacy_reset_at=now,
            updated_at=now,
        )
        profiles_reset += updated

        from django.apps import apps as django_apps

        if django_apps.is_installed("apps.intelligence"):
            django_apps.get_model("intelligence.LearningOutboxEvent").objects.filter(
                user_id=uid,
                status__in=("pending", "processing"),
            ).update(status="cancelled", locked_until=None, processed_at=now)
            django_apps.get_model("intelligence.LearningEvidence").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.LearnerConceptState").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.DirtyConceptQueue").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.PersonalBundle").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.AIGeneratedArtifact").objects.filter(
                owner_id=uid
            ).delete()
            django_apps.get_model("intelligence.Intervention").objects.filter(user_id=uid).delete()
            django_apps.get_model("intelligence.LearningDecision").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.DiagnosticHypothesis").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.StrategyOutcomeRecord").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.StarmoNudgeDelivery").objects.filter(
                user_id=uid
            ).delete()
            django_apps.get_model("intelligence.LearnerMemoryProfile").objects.filter(
                user_id=uid
            ).update(memory_epoch=target_epoch, memory_reset_at=now, updated_at=now)

    return {
        "records_evaluated": len(rows),
        "users_updated": users_updated,
        "profiles_reset": profiles_reset,
        "accounts_suppressed": accounts_suppressed,
    }
