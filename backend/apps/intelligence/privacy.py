"""WP-03 & §3 Privacy Engine: Memory Export, Memory Reset, and Backup-Gap-Resilient Suppression.

Key privacy invariants:
- Available independently of subscription status (D20) and Intelligence feature flags.
- Reuses P0's `User.memory_epoch` and `accounts.PrivacySuppressionRecord`.
- Atomically cancels all pending/processing `LearningOutboxEvent` rows, clears
  `LearningEvidence` and `LearnerConceptState`, resets `StudentLearningProfile`, and
  sets `LearnerMemoryProfile.memory_reset_at = now()`.
- Supports exporting/importing a checksummed external Privacy Suppression Manifest
  outside the PostgreSQL database so suppressions survive DB backup/PITR recovery-point gaps.
- Explicit legal honesty: opaque/hashed user identifiers in suppression records are
  **pseudonymized personal-linked data**, NEVER classified as anonymous data.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import PrivacySuppressionRecord, User
from apps.accounts.privacy_suppression import (
    apply_privacy_suppression_records,
    record_privacy_suppression,
)
from apps.study_plans.v3_models import PlanPatchProposal, StudentLearningProfile

from .memory_model import CALIBRATION_NOTICE_AR, CALIBRATION_NOTICE_EN
from .models import (
    AIGeneratedArtifact,
    DiagnosticHypothesis,
    DirtyConceptQueue,
    Intervention,
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningDecision,
    LearningEvent,
    LearningEvidence,
    LearningOutboxEvent,
    PersonalBundle,
    StarmoNudgeDelivery,
    StrategyOutcomeRecord,
)


def get_or_create_memory_profile(user: User) -> LearnerMemoryProfile:
    profile, _ = LearnerMemoryProfile.objects.get_or_create(
        user=user,
        defaults={"memory_epoch": int(getattr(user, "memory_epoch", 1))},
    )
    return profile


@transaction.atomic
def reset_learning_memory(
    *,
    user: User,
    reason: str = "student_requested_reset",
) -> dict[str, Any]:
    """Atomically wipe student's derived learning memory (P1 + P2) and fence all resurrection."""
    from apps.study_plans.intelligence_adapter import reconcile_intelligence_plan_tasks_for_user

    from .suppression_ledger import write_durable_suppression_abort

    locked_user = User.objects.select_for_update().get(pk=user.pk)
    suppression = record_privacy_suppression(
        user=locked_user,
        action=PrivacySuppressionRecord.Action.MEMORY_RESET,
        reason=reason,
    )
    try:
        now = suppression.effective_at
        new_epoch = int(locked_user.memory_epoch)

        profile, _ = LearnerMemoryProfile.objects.select_for_update().get_or_create(
            user=locked_user,
            defaults={"memory_epoch": new_epoch, "memory_reset_at": now},
        )
        profile.memory_epoch = new_epoch
        profile.memory_reset_at = now
        profile.save(update_fields=["memory_epoch", "memory_reset_at", "updated_at"])

        # Cancel ALL pending/processing outbox entries so queued jobs cannot resurrect memory.
        cancelled_outbox = LearningOutboxEvent.objects.filter(
            user=locked_user,
            status__in=(
                LearningOutboxEvent.Status.PENDING,
                LearningOutboxEvent.Status.PROCESSING,
            ),
        ).update(
            status=LearningOutboxEvent.Status.CANCELLED,
            locked_until=None,
            processed_at=now,
        )

        deleted_evidences, _ = LearningEvidence.objects.filter(user=locked_user).delete()
        deleted_states, _ = LearnerConceptState.objects.filter(user=locked_user).delete()

        # Wipe P2 derived decision, strategy, bundle, nudge delivery, and dirty queue rows cleanly.
        deleted_dirty, _ = DirtyConceptQueue.objects.filter(user=locked_user).delete()
        deleted_bundles, _ = PersonalBundle.objects.filter(user=locked_user).delete()
        AIGeneratedArtifact.objects.filter(owner=locked_user).delete()
        deleted_interventions, _ = Intervention.objects.filter(user=locked_user).delete()
        deleted_decisions, _ = LearningDecision.objects.filter(user=locked_user).delete()
        deleted_hypotheses, _ = DiagnosticHypothesis.objects.filter(user=locked_user).delete()
        deleted_strategy, _ = StrategyOutcomeRecord.objects.filter(user=locked_user).delete()
        deleted_nudges, _ = StarmoNudgeDelivery.objects.filter(user=locked_user).delete()
        cancelled_plan_patches = PlanPatchProposal.objects.filter(
            user=locked_user,
            status=PlanPatchProposal.Status.PROPOSED,
        ).update(
            status=PlanPatchProposal.Status.CANCELLED,
            confirm_token="",
            updated_at=now,
        )
        plan_reconcile = reconcile_intelligence_plan_tasks_for_user(
            user=locked_user, reason="memory_reset"
        )

        # Keep Study Plan 3.0 adaptive profile synchronized on memory reset.
        StudentLearningProfile.objects.filter(user=locked_user).update(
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
    except Exception:
        write_durable_suppression_abort(
            record_id=suppression.pk,
            reason="reset_learning_memory_exception_rollback",
        )
        raise

    user.memory_epoch = new_epoch
    return {
        "ok": True,
        "memory_epoch": new_epoch,
        "memory_reset_at": now.isoformat(),
        "suppression_record_id": str(suppression.pk),
        "cancelled_outbox_events": cancelled_outbox,
        "deleted_evidences": deleted_evidences,
        "deleted_concept_states": deleted_states,
        "deleted_dirty_concepts": deleted_dirty,
        "deleted_interventions": deleted_interventions,
        "deleted_decisions": deleted_decisions,
        "deleted_hypotheses": deleted_hypotheses,
        "deleted_strategy_records": deleted_strategy,
        "deleted_personal_bundles": deleted_bundles,
        "deleted_starmo_nudges": deleted_nudges,
        "cancelled_plan_patches": cancelled_plan_patches,
        "plan_reconciliation": plan_reconcile,
    }


def export_learning_memory(*, user: User) -> dict[str, Any]:
    """Export student's complete long-term learning memory (subscription- & flag-independent)."""
    profile = get_or_create_memory_profile(user)
    states = [
        {
            "concept_id": str(st.concept_id),
            "canonical_key": st.concept.canonical_key,
            "title_en": st.concept.title_en,
            "title_ar": st.concept.title_ar,
            "domain": st.concept.domain,
            "academic_year": st.concept.academic_year,
            "status": st.status,
            "scores": {
                "understanding": st.understanding_score,
                "retention": st.retention_score,
                "application": st.application_score,
                "recall": st.recall_score,
            },
            "confidence": st.confidence,
            "evidence_count": st.evidence_count,
            "distinct_items": st.distinct_items,
            "distinct_sessions": st.distinct_sessions,
            "last_practiced_at": st.last_practiced_at.isoformat() if st.last_practiced_at else None,
            "last_assessed_at": st.last_assessed_at.isoformat() if st.last_assessed_at else None,
            "next_review_at": st.next_review_at.isoformat() if st.next_review_at else None,
            "model_version": st.model_version,
            "recomputed_at": st.recomputed_at.isoformat(),
        }
        for st in LearnerConceptState.objects.select_related("concept")
        .filter(user=user)
        .order_by("concept__domain", "concept__canonical_key")
    ]
    evidences = [
        {
            "id": str(ev.pk),
            "concept_id": str(ev.concept_id),
            "event_id": str(ev.event_id),
            "dimension": ev.dimension,
            "evidence_kind": ev.evidence_kind,
            "outcome": ev.outcome,
            "weight": ev.weight,
            "difficulty": ev.difficulty,
            "item_type": ev.item_type,
            "item_key": ev.item_key,
            "session_day": ev.session_day.isoformat(),
            "is_valid": ev.is_valid,
            "invalidated_reason": ev.invalidated_reason,
            "occurred_at": ev.occurred_at.isoformat(),
        }
        for ev in LearningEvidence.objects.filter(user=user).order_by("-occurred_at")[:2000]
    ]
    interventions = [
        {
            "id": str(iv.pk),
            "concept_id": str(iv.concept_id),
            "intervention_type": iv.intervention_type,
            "status": iv.status,
            "priority_score": iv.priority_score,
            "effectiveness_delta": iv.effectiveness_delta,
            "created_at": iv.created_at.isoformat(),
        }
        for iv in Intervention.objects.filter(user=user).order_by("-created_at")[:500]
    ]
    bundles = [
        {
            "id": str(b.pk),
            "concept_id": str(b.concept_id),
            "tier": b.tier,
            "status": b.status,
            "title_en": b.title_en,
            "title_ar": b.title_ar,
            "created_at": b.created_at.isoformat(),
        }
        for b in PersonalBundle.objects.filter(user=user).order_by("-created_at")[:200]
    ]
    events_count = LearningEvent.objects.filter(user=user).count()
    return {
        "schema_version": 2,
        "exported_at": timezone.now().isoformat(),
        "calibration_notice": {
            "en": CALIBRATION_NOTICE_EN,
            "ar": CALIBRATION_NOTICE_AR,
        },
        "profile": {
            "personalization_enabled": profile.personalization_enabled,
            "starmo_mode": profile.starmo_mode,
            "active_reading_enabled": profile.active_reading_enabled,
            "ai_personal_content_opt_in": profile.ai_personal_content_opt_in,
            "memory_epoch": int(user.memory_epoch),
            "memory_reset_at": profile.memory_reset_at.isoformat()
            if profile.memory_reset_at
            else None,
        },
        "summary": {
            "concept_states_count": len(states),
            "evidences_exported": len(evidences),
            "interventions_exported": len(interventions),
            "personal_bundles_exported": len(bundles),
            "total_learning_events": events_count,
        },
        "concept_states": states,
        "evidences": evidences,
        "interventions": interventions,
        "personal_bundles": bundles,
    }


def export_privacy_suppression_manifest(*, destination: Path) -> dict[str, Any]:
    """Write a checksummed external Privacy Suppression Manifest outside the PostgreSQL DB.

    This file MUST be stored in an independent object-store bucket/volume separate from
    PostgreSQL backups so post-backup recovery replays suppressions recorded AFTER the
    backup timestamp. Contains pseudonymized user UUIDs (personal-linked, NOT anonymous)
    and zero direct PII (no email/name/answers).
    """
    records = [
        {
            "id": str(r.pk),
            "subject_user_id": str(r.subject_user_id),
            "action": r.action,
            "min_memory_epoch": int(r.min_memory_epoch),
            "effective_at": r.effective_at.isoformat(),
            "reason": r.reason,
        }
        for r in PrivacySuppressionRecord.objects.all().order_by("effective_at", "created_at")
    ]
    body_json = json.dumps(records, sort_keys=True, separators=(",", ":"))
    checksum = hashlib.sha256(body_json.encode("utf-8")).hexdigest()
    manifest = {
        "schema_version": 1,
        "classification": "pseudonymized_personal_linked_not_anonymous",
        "exported_at": timezone.now().isoformat(),
        "record_count": len(records),
        "sha256": checksum,
        "records": records,
    }
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return {
        "path": str(destination),
        "record_count": len(records),
        "sha256": checksum,
    }


@transaction.atomic
def apply_privacy_suppression_manifest(*, source: Path) -> dict[str, Any]:
    """Load an external Privacy Suppression Manifest and enforce every record after DB restore.

    Survives database recovery-point gaps: even if the restored PostgreSQL backup predates
    a student's reset or erasure (so the restored `PrivacySuppressionRecord` table lacks
    the newer row), replaying the external manifest restores the suppression record, bumps
    `memory_epoch`, cancels pending outbox rows, wipes resurrected `LearningEvidence` &
    `LearnerConceptState`, and enforces erasure/reset before traffic resumes.
    """
    raw = json.loads(source.read_text(encoding="utf-8"))
    records = raw.get("records", [])
    expected_sha = str(raw.get("sha256", ""))
    computed_sha = hashlib.sha256(
        json.dumps(records, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    if expected_sha and expected_sha != computed_sha:
        raise ValueError("Privacy suppression manifest checksum mismatch.")

    rehydrated_records: list[PrivacySuppressionRecord] = []
    intelligence_evidences_purged = 0
    intelligence_states_purged = 0
    outbox_cancelled = 0

    for item in records:
        rec_id = UUID(str(item["id"]))
        uid = UUID(str(item["subject_user_id"]))
        effective_at = datetime.fromisoformat(str(item["effective_at"]))
        rec, _ = PrivacySuppressionRecord.objects.get_or_create(
            pk=rec_id,
            defaults={
                "subject_user_id": uid,
                "action": str(item["action"]),
                "min_memory_epoch": int(item["min_memory_epoch"]),
                "effective_at": effective_at,
                "reason": str(item.get("reason", ""))[:120],
            },
        )
        rehydrated_records.append(rec)

    base_stats = apply_privacy_suppression_records(rehydrated_records)

    # Also enforce Intelligence-layer anti-resurrection for every suppressed subject.
    now = timezone.now()
    for rec in rehydrated_records:
        uid = rec.subject_user_id
        user = User.objects.select_for_update().filter(pk=uid).first()
        if user is None:
            continue
        target_epoch = max(int(user.memory_epoch), int(rec.min_memory_epoch))
        profile, _ = LearnerMemoryProfile.objects.select_for_update().get_or_create(
            user=user,
            defaults={"memory_epoch": target_epoch, "memory_reset_at": rec.effective_at},
        )
        if profile.memory_epoch < target_epoch or (
            profile.memory_reset_at is None or profile.memory_reset_at < rec.effective_at
        ):
            profile.memory_epoch = target_epoch
            profile.memory_reset_at = rec.effective_at
            profile.save(update_fields=["memory_epoch", "memory_reset_at", "updated_at"])

        outbox_cancelled += LearningOutboxEvent.objects.filter(
            user_id=uid,
            status__in=(
                LearningOutboxEvent.Status.PENDING,
                LearningOutboxEvent.Status.PROCESSING,
            ),
        ).update(
            status=LearningOutboxEvent.Status.CANCELLED,
            locked_until=None,
            processed_at=now,
        )
        if rec.action == PrivacySuppressionRecord.Action.ACCOUNT_ERASURE:
            ev_del, _ = LearningEvidence.objects.filter(user_id=uid).delete()
            st_del, _ = LearnerConceptState.objects.filter(user_id=uid).delete()
        else:
            ev_del, _ = LearningEvidence.objects.filter(
                user_id=uid, occurred_at__lte=rec.effective_at
            ).delete()
            st_del, _ = LearnerConceptState.objects.filter(
                user_id=uid, recomputed_at__lte=rec.effective_at
            ).delete()
            # Ensure no stale state remains if all evidences were wiped
            if not LearningEvidence.objects.filter(user_id=uid).exists():
                extra_st, _ = LearnerConceptState.objects.filter(user_id=uid).delete()
                st_del += extra_st
        intelligence_evidences_purged += ev_del
        intelligence_states_purged += st_del

    return {
        **base_stats,
        "manifest_records": len(rehydrated_records),
        "intelligence_evidences_purged": intelligence_evidences_purged,
        "intelligence_states_purged": intelligence_states_purged,
        "outbox_cancelled": outbox_cancelled,
    }
