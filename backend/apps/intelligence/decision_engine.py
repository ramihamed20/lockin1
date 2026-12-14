"""WP-04 Central Learning Decision Engine, Smart Recovery, Predictive Learning & Adaptive Strategy.

Single authoritative decision engine for Lock-in Intelligence P2:
- Strictly deterministic ($0 AI, zero external LLM calls).
- Cautious scientific diagnosis:
  * Unassessed != weak (cold-start -> no_action).
  * 1 isolated error NEVER diagnoses weakness (insufficient evidence -> check or no_action).
  * Skipped / exposure-only interactions carry weight=0.0 and are NEVER treated as wrong.
  * Historical mistakes never permanently label once recent independent mastery recovers.
  * Quarantined items are excluded from evidence and from every recommended resource.
  * Approved prerequisite traversal bounded to `max_depth=2` with entitlement/cohort checks.
  * Repeated failed remediation (>=2) escalates to ContentQualityFlag and stops regenerating.
  * Unseen-item + delayed-recall verification gate tracks real remediation effectiveness.
  * Priority: `0.35*need + 0.25*urgency + 0.20*value + 0.10*confidence + 0.10*prereq_value`.
  * Concurrency-safe deduplication & 48h cooldowns under User lock + DB partial unique index.
- Adaptive Learning Strategy:
  * Observational delayed-recall effectiveness by activity (difficulty/duration adjusted).
  * Separates exposure from actual learning.
  * Explicitly rejects fixed learning styles / VARK myths and NEVER claims causality.
  * Requires minimum sample size (`>= 4`) before proposing bounded, reversible weight shifts.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db import IntegrityError, transaction
from django.db.models import Avg, Count, Q
from django.db.models.functions import Coalesce
from django.utils import timezone

from apps.accounts.models import User
from apps.entitlements.services import entitlement_decision
from apps.knowledge.graph_services import (
    authorized_anchors_for_student,
    prerequisite_neighborhood,
    resolve_canonical_concept,
)
from apps.knowledge.models import CanonicalConcept, ContentAnchor
from apps.study_plans.availability import available_minutes
from apps.study_plans.models import StudyPlanProfile
from apps.study_plans.services import profile_for
from apps.study_plans.v3_models import PlanScope, StudyPlan
from platform_core.observability import providers

from .flags import is_flag_enabled
from .models import (
    ContentQualityFlag,
    DecisionPolicyVersion,
    DiagnosticHypothesis,
    DirtyConceptQueue,
    Intervention,
    LearnerConceptState,
    LearningDecision,
    LearningEvidence,
    StrategyOutcomeRecord,
    default_decision_policy_config,
)
from .privacy import get_or_create_memory_profile
from .quality import active_quarantine_flag_for_target, create_quality_flag

logger = logging.getLogger("lockin.intelligence.decision_engine")

_DIFFICULTY_ADJUST: dict[str, float] = {
    "easy": 0.85,
    "medium": 1.00,
    "hard": 1.25,
}


def get_active_decision_policy() -> tuple[dict[str, Any], DecisionPolicyVersion | None]:
    """Return active published DecisionPolicyVersion config merged with safe defaults."""
    base = default_decision_policy_config()
    published = (
        DecisionPolicyVersion.objects.filter(status=DecisionPolicyVersion.Status.PUBLISHED)
        .order_by("-version_number")
        .first()
    )
    if published is None or not isinstance(published.config, dict):
        return base, None
    merged = {**base, **published.config}
    if isinstance(published.config.get("priority_weights"), dict):
        merged["priority_weights"] = {
            **dict(base["priority_weights"]),
            **published.config["priority_weights"],
        }
    if isinstance(published.config.get("starmo_daily_caps"), dict):
        merged["starmo_daily_caps"] = {
            **dict(base["starmo_daily_caps"]),
            **published.config["starmo_daily_caps"],
        }
    return merged, published


def _primary_score(state: LearnerConceptState | None) -> float | None:
    if state is None:
        return None
    vals = [
        v
        for v in (
            state.understanding_score,
            state.retention_score,
            state.application_score,
            state.recall_score,
        )
        if v is not None
    ]
    if not vals:
        return None
    return round(sum(vals) / len(vals), 4)


def _has_premium_entitlement(user: User) -> bool:
    """All premium Intelligence features require full subscription (`content.premium`)."""
    return bool(entitlement_decision(user=user, entitlement_code="content.premium").allowed)


def _goal_for_intervention_type(interv_type: str) -> str:
    """Map InterventionType to canonical Master Plan §8.2B dedup `goal`."""
    mapping: dict[str, str] = {
        str(Intervention.InterventionType.TARGETED_RECOVERY): "mastery_recovery",
        str(Intervention.InterventionType.PREREQUISITE_RECOVERY): "prerequisite_remediation",
        str(Intervention.InterventionType.SHORT_DIAGNOSTIC_CHECK): "diagnostic_check",
        str(Intervention.InterventionType.PREVENTIVE_REVIEW): "preventive_readiness",
        str(Intervention.InterventionType.DELAYED_VERIFICATION): "stale_verification",
        str(Intervention.InterventionType.PERSONAL_BUNDLE): "mastery_recovery",
        str(Intervention.InterventionType.PLAN_PATCH_SUGGESTION): "plan_adaptation",
    }
    return mapping.get(str(interv_type), "mastery_recovery")


def _filter_unquarantined_anchors(anchors: list[ContentAnchor]) -> list[ContentAnchor]:
    clean: list[ContentAnchor] = []
    for anchor in anchors:
        flag = active_quarantine_flag_for_target(
            target_type=anchor.target_type,
            target_id=anchor.target_id,
            content_version_id=anchor.content_version_id,
        )
        if flag is None:
            clean.append(anchor)
    return clean


def _authorized_resources_summary(
    *,
    user: User,
    concept_id: UUID,
    limit: int = 5,
) -> list[dict[str, Any]]:
    """Return ONLY live-authorized, unquarantined resource descriptors (zero copyrighted body)."""
    anchors = _filter_unquarantined_anchors(
        authorized_anchors_for_student(user=user, concept_id=concept_id)
    )
    out: list[dict[str, Any]] = []
    for anchor in anchors[:limit]:
        out.append(
            {
                "anchor_id": str(anchor.pk),
                "target_type": anchor.target_type,
                "target_id": anchor.target_id,
                "content_version_id": str(anchor.content_version_id)
                if anchor.content_version_id
                else None,
                "academic_node_id": str(anchor.academic_node_id)
                if anchor.academic_node_id
                else None,
                "relevance_weight": anchor.relevance_weight,
            }
        )
    return out


def _exam_urgency_for_user(
    *,
    user: User,
    now: datetime,
    window_days: int,
    concept_id: UUID,
) -> tuple[float, int | None]:
    """Rank only deadlines tied to approved curriculum evidence where scope exists."""
    today = timezone.localdate(now, timezone=ZoneInfo(profile_for(user).timezone))
    plans = StudyPlan.objects.filter(
        user=user, status__in=(StudyPlan.Status.ACTIVE, StudyPlan.Status.RESCUE_ACTIVE)
    )
    upcoming_scopes = list(
        PlanScope.objects.filter(plan__in=plans)
        .annotate(deadline=Coalesce("subject_deadline", "plan__target_date"))
        .filter(deadline__gte=today)
        .order_by("deadline")
        .values_list("catalog_subject__source_node__path", "deadline")
    )
    if upcoming_scopes:
        node_paths = {
            anchor.academic_node.path
            for anchor in _filter_unquarantined_anchors(
                authorized_anchors_for_student(user=user, concept_id=concept_id)
            )
            if anchor.academic_node is not None
        }
        nearest_date = next(
            (
                deadline
                for path, deadline in upcoming_scopes
                if path and any(node_path.startswith(path) for node_path in node_paths)
            ),
            None,
        )
    else:
        # Unscoped plans can supply urgency where no upcoming subject deadline is known.
        nearest_date = (
            plans.filter(scopes__isnull=True, target_date__gte=today)
            .order_by("target_date")
            .values_list("target_date", flat=True)
            .first()
        )
    if nearest_date is None:
        return 0.15, None
    days_left = max(0, (nearest_date - today).days)
    if days_left <= 3:
        return 1.0, days_left
    if days_left <= 7:
        return 0.85, days_left
    if days_left <= window_days:
        return 0.65, days_left
    if days_left <= 30:
        return 0.40, days_left
    return 0.20, days_left


def _daily_minutes_budget(user: User, now: datetime) -> int:
    profile = StudyPlanProfile.objects.filter(user=user).first()
    if profile is None:
        return 90
    return available_minutes(profile, timezone.localdate(now, timezone=ZoneInfo(profile.timezone)))


def _compute_priority(
    *,
    need: float,
    exam_urgency: float,
    expected_value: float,
    confidence: float,
    prereq_value: float,
    weights: dict[str, float],
) -> tuple[float, dict[str, float]]:
    n = max(0.0, min(1.0, float(need)))
    e = max(0.0, min(1.0, float(exam_urgency)))
    v = max(0.0, min(1.0, float(expected_value)))
    c = max(0.0, min(1.0, float(confidence)))
    p = max(0.0, min(1.0, float(prereq_value)))
    score = (
        float(weights.get("need", 0.35)) * n
        + float(weights.get("exam_urgency", 0.25)) * e
        + float(weights.get("expected_value", 0.20)) * v
        + float(weights.get("confidence", 0.10)) * c
        + float(weights.get("prereq_value", 0.10)) * p
    )
    clamped = round(max(0.0, min(1.0, score)), 4)
    return clamped, {
        "need": round(n, 4),
        "exam_urgency": round(e, 4),
        "expected_value": round(v, 4),
        "confidence": round(c, 4),
        "prereq_value": round(p, 4),
    }


def _escalate_to_content_quality(
    *,
    concept: CanonicalConcept,
    recent_item_keys: list[str],
    failed_count: int,
) -> ContentQualityFlag | None:
    """Open (idempotently) a ContentQualityFlag ticket on repeated failed remediation."""
    target_id = recent_item_keys[0] if recent_item_keys else f"concept:{concept.canonical_key}"
    existing = ContentQualityFlag.objects.filter(
        target_id=target_id,
        status__in=(ContentQualityFlag.Status.OPEN, ContentQualityFlag.Status.QUARANTINED),
    ).first()
    if existing is not None:
        return existing
    return create_quality_flag(
        actor=None,
        target_type=ContentQualityFlag.TargetType.CONTENT_ANCHOR,
        target_id=target_id,
        severity=ContentQualityFlag.Severity.MEDIUM,
        reason_code=ContentQualityFlag.ReasonCode.AMBIGUOUS_WORDING,
        notes=(
            f"Automated P2 escalation: {failed_count} consecutive failed remediations "
            f"observed for concept {concept.canonical_key}. Requires human content review."
        ),
    )


def evaluate_concept_for_user(
    *,
    user: User,
    concept_id: UUID,
    now: datetime | None = None,
    bypass_flag: bool = False,
) -> dict[str, Any]:
    """Run the central deterministic DecisionEngine for one `(user, concept)` under lock.

    Strictly enforces:
    - Full-subscription entitlement (`content.premium` required; questions-only receives NO
      premium Intelligence decisions/interventions while retaining existing Questions & Review).
    - Personalization opt-out (`personalization_enabled=False`) suppresses automatic decisions.
    - 30-day stale-evidence verification policy (distinct from 21-day beta_v1 retention decay).
    - 14-day evidence window separating low-priority vs high-priority diagnostic candidates.
    - 48-hour dismissal and intervention cooldowns.
    - Two-stage unseen + delayed (3-7d) verification gate before resolving remediation.
    - `(user, concept, goal)` DB deduplication + cross-goal simultaneous conflict prevention.
    """
    if not bypass_flag and not is_flag_enabled("smart_recovery_v1"):
        return {"status": "disabled", "decision_type": LearningDecision.DecisionType.NO_ACTION}

    eval_now = now or timezone.now()
    policy, policy_obj = get_active_decision_policy()
    weights = dict(policy["priority_weights"])

    with transaction.atomic():
        locked_user = User.objects.select_for_update().filter(pk=user.pk).first()
        if (
            locked_user is None
            or not locked_user.is_active
            or locked_user.status == User.Status.DELETED
        ):
            return {
                "status": "skipped_inactive",
                "decision_type": LearningDecision.DecisionType.NO_ACTION,
            }

        current_epoch = int(locked_user.memory_epoch)
        mem_profile = get_or_create_memory_profile(locked_user)
        if not mem_profile.personalization_enabled:
            return {
                "status": "personalization_disabled",
                "decision_type": LearningDecision.DecisionType.NO_ACTION,
            }

        # Approved full-subscription eligibility policy: `content.premium` REQUIRED.
        if not _has_premium_entitlement(locked_user):
            return {
                "status": "unentitled",
                "decision_type": LearningDecision.DecisionType.NO_ACTION,
            }

        concept = resolve_canonical_concept(concept_id)
        if concept.status != CanonicalConcept.Status.PUBLISHED:
            return {
                "status": "concept_not_published",
                "decision_type": LearningDecision.DecisionType.NO_ACTION,
            }

        state = LearnerConceptState.objects.filter(user=locked_user, concept=concept).first()
        valid_evidences = list(
            LearningEvidence.objects.select_related("event")
            .filter(
                user=locked_user,
                concept=concept,
                is_valid=True,
                evidence_kind__in=(
                    LearningEvidence.EvidenceKind.OBJECTIVE,
                    LearningEvidence.EvidenceKind.RUBRIC_GRADED,
                ),
                outcome__isnull=False,
                weight__gt=0.0,
            )
            .order_by("-occurred_at", "-id")[:50]
        )

        # 1) Cold-start / unassessed -> unassessed != weak -> NO ACTION
        if state is None or len(valid_evidences) == 0:
            return {
                "status": "unassessed_no_action",
                "decision_type": LearningDecision.DecisionType.NO_ACTION,
            }

        # Check active two-stage verification gate first (unseen check + 3-7d delayed recall).
        verify_res = _verify_active_interventions_unlocked(
            user=locked_user,
            concept=concept,
            state=state,
            valid_evidences=valid_evidences,
            policy=policy,
            now=eval_now,
        )

        # Check 48h dismissal cooldown & 48h intervention cooldown for this concept.
        interv_cooldown_h = max(1, int(policy.get("intervention_cooldown_hours", 48)))
        cooldown_cutoff = eval_now - timedelta(hours=interv_cooldown_h)
        active_dismissal = Intervention.objects.filter(
            user=locked_user,
            concept=concept,
            memory_epoch=current_epoch,
            status=Intervention.Status.DISMISSED,
            cooldown_until__gt=eval_now,
        ).first()
        recent_resolved_or_cancelled = (
            None
            if active_dismissal is not None
            else Intervention.objects.filter(
                user=locked_user,
                concept=concept,
                memory_epoch=current_epoch,
                status__in=(Intervention.Status.VERIFIED, Intervention.Status.CANCELLED),
                updated_at__gt=cooldown_cutoff,
            ).first()
        )
        if active_dismissal is not None or recent_resolved_or_cancelled is not None:
            cooldown_until = (
                active_dismissal.cooldown_until
                if active_dismissal is not None
                else (recent_resolved_or_cancelled.updated_at + timedelta(hours=interv_cooldown_h))  # type: ignore[union-attr]
            )
            decision = LearningDecision.objects.create(
                user=locked_user,
                concept=concept,
                decision_type=LearningDecision.DecisionType.NO_ACTION,
                priority_score=0.0,
                score_breakdown={"cooldown_active": 1.0},
                rationale_en=(
                    "A 48-hour intervention cooldown is currently active for this concept."
                ),
                rationale_ar="فترة التهدئة (48 ساعة) نشطة حالياً لهذا المفهوم.",
                policy_version=policy_obj,
                memory_epoch=current_epoch,
            )
            return {
                "status": "cooldown_suppressed",
                "decision_id": str(decision.pk),
                "decision_type": decision.decision_type,
                "cooldown_until": cooldown_until.isoformat() if cooldown_until else None,
                "verified_updates": verify_res,
            }

        # Repeated failed remediation escalation -> stop regenerating & open QualityFlag.
        failed_remediations = Intervention.objects.filter(
            user=locked_user,
            concept=concept,
            memory_epoch=current_epoch,
            status__in=(
                Intervention.Status.FAILED_REMEDIATION,
                Intervention.Status.ESCALATED_QUALITY,
            ),
        ).count()
        max_failed = int(policy.get("max_failed_remediations_before_escalation", 2))
        if failed_remediations >= max_failed:
            recent_items = [ev.item_key for ev in valid_evidences[:3] if ev.item_key]
            qflag = _escalate_to_content_quality(
                concept=concept,
                recent_item_keys=recent_items,
                failed_count=failed_remediations,
            )
            DiagnosticHypothesis.objects.filter(
                user=locked_user, concept=concept, status=DiagnosticHypothesis.Status.ACTIVE
            ).update(status=DiagnosticHypothesis.Status.SUPERSEDED)
            hyp = DiagnosticHypothesis.objects.create(
                user=locked_user,
                concept=concept,
                hypothesis_type=DiagnosticHypothesis.HypothesisType.CONTENT_DEFECT_SUSPECTED,
                confidence=0.75,
                evidence_summary={
                    "failed_remediations": failed_remediations,
                    "quality_flag_id": str(qflag.pk) if qflag else None,
                },
                explanation_en=(
                    "Repeated remediation attempts did not resolve this concept. Escalated to "
                    "human content quality review instead of regenerating more tasks."
                ),
                explanation_ar=(
                    "لم تحل محاولات التعويض المتكررة هذا المفهوم؛ تم تصعيده لمراجعة جودة المحتوى "
                    "البشرية وإيقاف توليد مهام إضافية."
                ),
                policy_version=policy_obj,
                memory_epoch=current_epoch,
            )
            decision = LearningDecision.objects.create(
                user=locked_user,
                concept=concept,
                hypothesis=hyp,
                decision_type=LearningDecision.DecisionType.ESCALATE_CONTENT_QUALITY,
                priority_score=0.0,
                score_breakdown={"escalated_quality": 1.0},
                rationale_en=hyp.explanation_en,
                rationale_ar=hyp.explanation_ar,
                policy_version=policy_obj,
                memory_epoch=current_epoch,
            )
            Intervention.objects.filter(
                user=locked_user,
                concept=concept,
                memory_epoch=current_epoch,
                status=Intervention.Status.FAILED_REMEDIATION,
            ).update(status=Intervention.Status.ESCALATED_QUALITY, updated_at=eval_now)
            return {
                "status": "escalated_content_quality",
                "hypothesis_id": str(hyp.pk),
                "decision_id": str(decision.pk),
                "decision_type": decision.decision_type,
                "quality_flag_id": str(qflag.pk) if qflag else None,
                "verified_updates": verify_res,
            }

        # Gather Master Plan §9.2 cautious diagnostic evidence metrics.
        primary = _primary_score(state)
        evidence_window_days = max(1, int(policy.get("evidence_window_days", 14)))
        window_cutoff = eval_now - timedelta(days=evidence_window_days)

        # Exclude errors outside the approved 14-day diagnostic window.
        window_evidences = [ev for ev in valid_evidences if ev.occurred_at >= window_cutoff]
        window_errors = [ev for ev in window_evidences if (ev.outcome or 0.0) < 0.5]
        error_distinct_items = {ev.item_key for ev in window_errors}
        error_distinct_sessions = {ev.session_day for ev in window_errors}
        error_distinct_sources = {
            str(ev.event.source_system) for ev in window_errors if ev.event_id
        }
        all_distinct_items = {ev.item_key for ev in valid_evidences}
        recent_3 = valid_evidences[:3]
        recent_3_avg = sum(float(ev.outcome or 0.0) for ev in recent_3) / max(1, len(recent_3))

        min_errors = int(policy.get("min_errors_for_weakness", 2))
        min_distinct = int(policy.get("min_distinct_items_for_diagnosis", 2))
        high_min_errors = int(policy.get("high_priority_min_errors", 3))
        high_min_spread = int(policy.get("high_priority_min_sessions_or_sources", 2))
        weak_thresh = float(policy.get("weak_score_threshold", 0.55))
        strong_thresh = float(policy.get("strong_score_threshold", 0.80))
        # Master Plan §9.1: 30-day stale-evidence verification (distinct from 21d retention tau).
        stale_days = int(policy.get("stale_days_threshold", 30))
        exam_window_days = int(policy.get("preventive_exam_window_days", 14))

        low_priority_candidate = (
            len(window_errors) >= min_errors and len(error_distinct_items) >= min_distinct
        )
        high_priority_candidate = (
            low_priority_candidate
            and len(window_errors) >= high_min_errors
            and (
                len(error_distinct_sessions) >= high_min_spread
                or len(error_distinct_sources) >= high_min_spread
            )
        )
        diagnostic_tier = (
            "high_priority_candidate"
            if high_priority_candidate
            else ("low_priority_candidate" if low_priority_candidate else "none")
        )

        exam_urgency, days_to_exam = _exam_urgency_for_user(
            user=locked_user, now=eval_now, window_days=exam_window_days, concept_id=concept_id
        )
        daily_minutes = _daily_minutes_budget(locked_user, eval_now)
        limited_time = daily_minutes <= 35

        days_since_assessed = (
            max(0.0, (eval_now - state.last_assessed_at).total_seconds() / 86400.0)
            if state.last_assessed_at is not None
            else 0.0
        )
        is_stale = (
            state.status == LearnerConceptState.Status.NEEDS_VERIFICATION
            or days_since_assessed > float(stale_days)
        )

        # Historical mistakes NEVER permanently label once recent independent performance recovers.
        recent_recovered = len(recent_3) >= 3 and recent_3_avg >= strong_thresh

        hypothesis_type = DiagnosticHypothesis.HypothesisType.ON_TRACK
        decision_type = LearningDecision.DecisionType.NO_ACTION
        root_prereq: CanonicalConcept | None = None
        prereq_depth = 0
        need = 0.0
        expected_value = 0.0
        prereq_value = 0.0
        expl_en = ""
        expl_ar = ""
        interv_type: str | None = None
        title_en = ""
        title_ar = ""
        estimated_minutes = 10

        # Case A: Historical mistakes superseded by strong recent mastery, OR already strong & fresh
        if (
            recent_recovered or (state.status == LearnerConceptState.Status.GOOD_EVIDENCE)
        ) and not is_stale:
            review_due_soon = (
                state.next_review_at is not None
                and state.next_review_at <= eval_now + timedelta(hours=48)
                and days_to_exam is not None
                and days_to_exam <= exam_window_days
            )
            if review_due_soon:
                hypothesis_type = DiagnosticHypothesis.HypothesisType.PREVENTIVE_READINESS
                decision_type = LearningDecision.DecisionType.PREVENTIVE_REVIEW
                interv_type = Intervention.InterventionType.PREVENTIVE_REVIEW
                need = 0.45
                expected_value = 0.70 if not limited_time else 0.50
                prereq_value = 0.25
                estimated_minutes = 8 if limited_time else 12
                expl_en = (
                    f"Upcoming exam in {days_to_exam} days; a short preventive recall check on "
                    f"{concept.title_en} keeps retention sharp."
                )
                expl_ar = (
                    f"الامتحان القادم بعد {days_to_exam} يوماً؛ مراجعة استباقية قصيرة لمفهوم "
                    f"{concept.title_ar} تحافظ على قوة الاستبقاء."
                )
                title_en = f"Preventive recall: {concept.title_en}"
                title_ar = f"مراجعة استباقية: {concept.title_ar}"
            else:
                hypothesis_type = DiagnosticHypothesis.HypothesisType.ON_TRACK
                decision_type = LearningDecision.DecisionType.NO_ACTION
                expl_en = (
                    f"Recent evidence on {concept.title_en} is strong; no intervention needed."
                )
                expl_ar = f"الأدلة الحديثة لمفهوم {concept.title_ar} قوية؛ لا حاجة لتدخل إضافي."

        # Case B: Stale evidence (> 30 days) -> delayed verification check (NEVER full weakness)
        elif is_stale and (primary is None or primary >= weak_thresh):
            days_int = int(days_since_assessed)
            hypothesis_type = DiagnosticHypothesis.HypothesisType.FORGETTING_DECAY
            decision_type = LearningDecision.DecisionType.DELAYED_VERIFICATION
            interv_type = Intervention.InterventionType.DELAYED_VERIFICATION
            need = min(1.0, 0.50 + min(0.40, days_since_assessed / 60.0))
            expected_value = 0.75 if not limited_time else 0.55
            prereq_value = 0.20
            estimated_minutes = 6 if limited_time else 10
            expl_en = (
                f"Evidence for {concept.title_en} is {days_int} days old (>30d policy). "
                "A quick unseen verification check confirms durable recall."
            )
            expl_ar = (
                f"أدلة مفهوم {concept.title_ar} مرّ عليها {days_int} يوماً (>30 يوماً). "
                "تحقق سريع بأسئلة غير مرئية يؤكد ثبات الاستدعاء."
            )
            title_en = f"Quick verification: {concept.title_en}"
            title_ar = f"تحقق سريع: {concept.title_ar}"

        # Case C: Below low_priority_candidate threshold (e.g. 1 isolated error or outside 14d)
        elif not low_priority_candidate or len(all_distinct_items) < min_distinct:
            if len(window_errors) == 1:
                hypothesis_type = DiagnosticHypothesis.HypothesisType.INSUFFICIENT_EVIDENCE
                decision_type = LearningDecision.DecisionType.SHORT_DIAGNOSTIC_CHECK
                interv_type = Intervention.InterventionType.SHORT_DIAGNOSTIC_CHECK
                need = 0.30
                expected_value = 0.45 if not limited_time else 0.35
                prereq_value = 0.15
                estimated_minutes = 5
                expl_en = (
                    f"Only one isolated mistake was recorded on {concept.title_en}. "
                    "We avoid diagnosing weakness from one error; try a 2-question check."
                )
                expl_ar = (
                    f"تم تسجيل خطأ واحد منفرد فقط في مفهوم {concept.title_ar}. "
                    "لا نشخّص ضعفاً من خطأ واحد؛ يمكنك تجربة تحقق قصير من سؤالين للتأكد."
                )
                title_en = f"Optional quick check: {concept.title_en}"
                title_ar = f"تحقق قصير اختياري: {concept.title_ar}"
            else:
                hypothesis_type = DiagnosticHypothesis.HypothesisType.INSUFFICIENT_EVIDENCE
                decision_type = LearningDecision.DecisionType.NO_ACTION
                expl_en = f"Not enough recent independent evidence yet for {concept.title_en}."
                expl_ar = f"لا توجد أدلة حديثة مستقلة كافية بعد لمفهوم {concept.title_ar}."

        # Case D: Confirmed candidate within 14d window (>=2 distinct items) & weak score
        elif primary is not None and primary < weak_thresh:
            # High-priority candidate gets full scale; low-priority is bounded conservatively.
            tier_scale = 1.0 if high_priority_candidate else 0.72

            max_depth = min(2, max(1, int(policy.get("prereq_max_depth", 2))))
            prereqs = prerequisite_neighborhood(concept_id=concept.pk, max_depth=max_depth)
            weak_prereq: tuple[CanonicalConcept, int, float] | None = None
            if prereqs:
                prereq_ids = [UUID(item["concept_id"]) for item in prereqs]
                prereq_states = {
                    st.concept_id: st
                    for st in LearnerConceptState.objects.filter(
                        user=locked_user, concept_id__in=prereq_ids
                    )
                }
                for item in prereqs:
                    pid = UUID(item["concept_id"])
                    pst = prereq_states.get(pid)
                    pscore = _primary_score(pst)
                    if (
                        pst is not None
                        and pst.evidence_count >= 2
                        and pscore is not None
                        and pscore < weak_thresh
                    ):
                        candidate_concept = CanonicalConcept.objects.filter(
                            pk=pid, status=CanonicalConcept.Status.PUBLISHED
                        ).first()
                        if candidate_concept is not None:
                            weak_prereq = (candidate_concept, int(item["depth"]), pscore)
                            break

            if weak_prereq is not None:
                root_prereq, prereq_depth, prereq_score = weak_prereq
                hypothesis_type = DiagnosticHypothesis.HypothesisType.PREREQUISITE_GAP
                decision_type = LearningDecision.DecisionType.PREREQUISITE_RECOVERY
                interv_type = Intervention.InterventionType.PREREQUISITE_RECOVERY
                need = min(1.0, max(0.65, 1.0 - primary)) * tier_scale
                expected_value = (0.85 if not limited_time else 0.65) * tier_scale
                prereq_value = 0.95 if prereq_depth == 1 else 0.80
                estimated_minutes = 10 if limited_time else 15
                expl_en = (
                    f"Repeated errors on {concept.title_en} coincide with an unmastered "
                    f"prerequisite: {root_prereq.title_en} "
                    f"(score {round(prereq_score * 100)}%, depth {prereq_depth}). "
                    "Reviewing the foundation first is recommended."
                )
                expl_ar = (
                    f"الأخطاء المتكررة في {concept.title_ar} مرتبطة بمتطلب سابق يحتاج تثبيتاً: "
                    f"{root_prereq.title_ar} ({round(prereq_score * 100)}%). "
                    "يُنصح بتثبيت الأساس أولاً."
                )
                title_en = f"Prerequisite bridge: {root_prereq.title_en}"
                title_ar = f"جسر المتطلب السابق: {root_prereq.title_ar}"
            elif (
                state.understanding_score is not None
                and state.understanding_score >= 0.65
                and state.application_score is not None
                and state.application_score < weak_thresh
            ):
                hypothesis_type = DiagnosticHypothesis.HypothesisType.APPLICATION_GAP
                decision_type = LearningDecision.DecisionType.TARGETED_RECOVERY
                interv_type = Intervention.InterventionType.TARGETED_RECOVERY
                need = min(1.0, max(0.60, 1.0 - state.application_score)) * tier_scale
                expected_value = (0.80 if not limited_time else 0.60) * tier_scale
                prereq_value = 0.30
                estimated_minutes = 10 if limited_time else 15
                expl_en = (
                    f"Understanding of {concept.title_en} is solid, yet clinical/written "
                    "needs targeted practice across unseen cases."
                )
                expl_ar = (
                    f"فهمك لمفهوم {concept.title_ar} جيد، لكن التطبيق العملي يحتاج تدريباً مركّزاً "
                    "على حالات غير مرئية."
                )
                title_en = f"Application practice: {concept.title_en}"
                title_ar = f"تدريب تطبيقي: {concept.title_ar}"
            else:
                hypothesis_type = DiagnosticHypothesis.HypothesisType.CONCEPTUAL_GAP
                decision_type = LearningDecision.DecisionType.TARGETED_RECOVERY
                interv_type = Intervention.InterventionType.TARGETED_RECOVERY
                need = min(1.0, max(0.60, 1.0 - primary)) * tier_scale
                expected_value = (0.82 if not limited_time else 0.62) * tier_scale
                prereq_value = 0.35
                estimated_minutes = 10 if limited_time else 15
                expl_en = (
                    f"{len(error_distinct_items)} distinct errors recorded on {concept.title_en} "
                    f"within {evidence_window_days} days. A focused recovery bundle and unseen "
                    "verification check are recommended."
                )
                expl_ar = (
                    f"تم تسجيل {len(error_distinct_items)} أخطاء في مفهوم {concept.title_ar}. "
                    "يُنصح بحزمة تعويض مركّزة يليها تحقق غير مرئي."
                )
                title_en = f"Smart recovery: {concept.title_en}"
                title_ar = f"تعويض ذكي: {concept.title_ar}"
        else:
            hypothesis_type = DiagnosticHypothesis.HypothesisType.ON_TRACK
            decision_type = LearningDecision.DecisionType.NO_ACTION
            expl_en = f"{concept.title_en} is progressing steadily; continue normal study."
            expl_ar = f"مفهوم {concept.title_ar} يتقدم بثبات؛ استمر في خطتك المعتادة."

        priority_score, score_breakdown = _compute_priority(
            need=need,
            exam_urgency=exam_urgency,
            expected_value=expected_value,
            confidence=float(state.confidence),
            prereq_value=prereq_value,
            weights=weights,
        )

        # Persist cautious DiagnosticHypothesis & authoritative LearningDecision.
        DiagnosticHypothesis.objects.filter(
            user=locked_user, concept=concept, status=DiagnosticHypothesis.Status.ACTIVE
        ).update(status=DiagnosticHypothesis.Status.SUPERSEDED, updated_at=eval_now)

        hyp = DiagnosticHypothesis.objects.create(
            user=locked_user,
            concept=concept,
            hypothesis_type=hypothesis_type,
            status=DiagnosticHypothesis.Status.ACTIVE,
            confidence=float(state.confidence),
            root_prerequisite=root_prereq,
            prerequisite_depth=prereq_depth,
            evidence_summary={
                "diagnostic_tier": diagnostic_tier,
                "evidence_window_days": evidence_window_days,
                "evidence_count": state.evidence_count,
                "distinct_items": state.distinct_items,
                "error_count_window": len(window_errors),
                "error_distinct_items": len(error_distinct_items),
                "error_distinct_sessions": len(error_distinct_sessions),
                "error_distinct_sources": len(error_distinct_sources),
                "primary_score": primary,
                "recent_3_avg": round(recent_3_avg, 4),
                "days_since_assessed": round(days_since_assessed, 2),
                "stale_days_threshold": stale_days,
                "limited_study_time": limited_time,
                "daily_minutes": daily_minutes,
            },
            explanation_en=expl_en,
            explanation_ar=expl_ar,
            policy_version=policy_obj,
            memory_epoch=current_epoch,
        )

        decision = LearningDecision.objects.create(
            user=locked_user,
            concept=concept,
            hypothesis=hyp,
            decision_type=decision_type,
            priority_score=priority_score,
            score_breakdown=score_breakdown,
            rationale_en=expl_en,
            rationale_ar=expl_ar,
            policy_version=policy_obj,
            memory_epoch=current_epoch,
        )

        intervention: Intervention | None = None
        if interv_type is not None:
            goal = _goal_for_intervention_type(interv_type)
            resource_concept_id = root_prereq.pk if root_prereq is not None else concept.pk
            authorized_resources = _authorized_resources_summary(
                user=locked_user,
                concept_id=resource_concept_id,
                limit=5,
            )
            payload: dict[str, Any] = {
                "hypothesis_type": hypothesis_type,
                "diagnostic_tier": diagnostic_tier,
                "goal": goal,
                "concept_key": concept.canonical_key,
                "estimated_minutes": estimated_minutes,
                "limited_study_time": limited_time,
                "authorized_resources": authorized_resources,
                "subscription_tier": "full",
                "requires_unseen_verification": True,
                "verification_delay_days_min": int(policy.get("verification_delay_days_min", 3)),
                "verification_delay_days_max": int(policy.get("verification_delay_days_max", 7)),
            }
            if root_prereq is not None:
                payload["root_prerequisite"] = {
                    "concept_id": str(root_prereq.pk),
                    "canonical_key": root_prereq.canonical_key,
                    "title_en": root_prereq.title_en,
                    "title_ar": root_prereq.title_ar,
                    "academic_year": root_prereq.academic_year,
                    "depth": prereq_depth,
                }

            active_statuses = (
                Intervention.Status.PROPOSED,
                Intervention.Status.ACCEPTED,
                Intervention.Status.SNOOZED,
            )
            # Single-arbitrator cross-goal conflict prevention on (user, concept):
            # Never allow conflicting simultaneous active interventions even for different goals.
            conflicting_other_goal = list(
                Intervention.objects.filter(
                    user=locked_user,
                    concept=concept,
                    status__in=active_statuses,
                ).exclude(goal=goal)
            )
            blocked_by_in_flight = next(
                (
                    iv
                    for iv in conflicting_other_goal
                    if iv.status in (Intervention.Status.ACCEPTED, Intervention.Status.SNOOZED)
                    or float(iv.priority_score) > priority_score
                ),
                None,
            )
            if blocked_by_in_flight is not None:
                intervention = blocked_by_in_flight
            else:
                if conflicting_other_goal:
                    Intervention.objects.filter(
                        pk__in=[iv.pk for iv in conflicting_other_goal]
                    ).update(status=Intervention.Status.EXPIRED, updated_at=eval_now)

                # Deduplicate on approved Master Plan §8.2B (user, concept, goal) contract.
                existing_active = Intervention.objects.filter(
                    user=locked_user,
                    concept=concept,
                    goal=goal,
                    status__in=active_statuses,
                ).first()
                if existing_active is not None:
                    merged_payload = dict(payload)
                    existing_payload = (
                        existing_active.payload if isinstance(existing_active.payload, dict) else {}
                    )
                    if existing_payload.get("auto_bundle_id") and not merged_payload.get(
                        "auto_bundle_id"
                    ):
                        merged_payload["auto_bundle_id"] = existing_payload["auto_bundle_id"]
                    existing_active.decision = decision
                    existing_active.intervention_type = interv_type
                    existing_active.priority_score = priority_score
                    existing_active.title_en = title_en[:200]
                    existing_active.title_ar = title_ar[:200]
                    existing_active.body_en = expl_en
                    existing_active.body_ar = expl_ar
                    existing_active.payload = merged_payload
                    existing_active.save(
                        update_fields=[
                            "decision",
                            "intervention_type",
                            "priority_score",
                            "title_en",
                            "title_ar",
                            "body_en",
                            "body_ar",
                            "payload",
                            "updated_at",
                        ]
                    )
                    intervention = existing_active
                else:
                    try:
                        intervention = Intervention.objects.create(
                            user=locked_user,
                            concept=concept,
                            decision=decision,
                            intervention_type=interv_type,
                            goal=goal,
                            channel=Intervention.Channel.MEMORY_PANEL,
                            status=Intervention.Status.PROPOSED,
                            priority_score=priority_score,
                            title_en=title_en[:200],
                            title_ar=title_ar[:200],
                            body_en=expl_en,
                            body_ar=expl_ar,
                            payload=payload,
                            baseline_score=primary,
                            verification_due_at=eval_now
                            + timedelta(days=int(policy.get("verification_delay_days_min", 3))),
                            memory_epoch=current_epoch,
                        )
                    except IntegrityError:
                        intervention = Intervention.objects.filter(
                            user=locked_user,
                            concept=concept,
                            goal=goal,
                            status__in=active_statuses,
                        ).first()

            # Optional automatic Tier 0/1 PersonalBundle attachment for recovery interventions
            # when `personal_bundle_deterministic` is enabled ($0 AI, strictly content.premium).
            if (
                intervention is not None
                and interv_type
                in (
                    Intervention.InterventionType.TARGETED_RECOVERY,
                    Intervention.InterventionType.PREREQUISITE_RECOVERY,
                )
                and is_flag_enabled("personal_bundle_deterministic")
            ):
                from .bundles import assemble_personal_bundle
                from .models import PersonalBundle

                if not PersonalBundle.objects.filter(
                    user=locked_user,
                    intervention=intervention,
                    memory_epoch=current_epoch,
                ).exists():
                    try:
                        auto_bundle = assemble_personal_bundle(
                            user=locked_user,
                            concept_id=concept.pk,
                            intervention_id=intervention.pk,
                            trigger=PersonalBundle.AssemblyTrigger.AUTO_RECOVERY,
                            now=eval_now,
                        )
                        updated_payload = dict(intervention.payload or {})
                        updated_payload["auto_bundle_id"] = auto_bundle["id"]
                        intervention.payload = updated_payload
                        intervention.save(update_fields=["payload", "updated_at"])
                    except (PermissionError, ValueError):
                        pass

        providers.metric_sink.increment(
            "intelligence.decision.evaluated",
            attributes={"decision_type": decision_type},
        )
        return {
            "status": "evaluated",
            "hypothesis_id": str(hyp.pk),
            "hypothesis_type": hyp.hypothesis_type,
            "diagnostic_tier": diagnostic_tier,
            "decision_id": str(decision.pk),
            "decision_type": decision.decision_type,
            "priority_score": decision.priority_score,
            "score_breakdown": score_breakdown,
            "intervention_id": str(intervention.pk) if intervention else None,
            "intervention_type": intervention.intervention_type if intervention else None,
            "intervention_goal": intervention.goal if intervention else None,
            "verified_updates": verify_res,
        }


def _verify_active_interventions_unlocked(
    *,
    user: User,
    concept: CanonicalConcept,
    state: LearnerConceptState,
    valid_evidences: list[LearningEvidence],
    policy: dict[str, Any],
    now: datetime,
) -> list[dict[str, Any]]:
    """Enforce Master Plan §9.2 two-stage verification gate:

    Stage 1: Independent unseen check (`item_key` never seen before intervention creation)
             with outcome >= 0.70 records `unseen_verified_at` and opens the 3-7 day
             delayed recall window. Same-item or 24-hour repeats NEVER resolve an intervention.
    Stage 2: Delayed recall check occurring 3-7 days
             (`min_delay_hours <= elapsed <= max_delay_hours`, default 72h..168h) AFTER Stage 1
             (`unseen_verified_at`) on an unseen item resolves the intervention to `VERIFIED`
             (if avg >= 0.70) or `FAILED_REMEDIATION` (if < 0.50).
    """
    min_delay_hours = int(policy.get("verification_delay_days_min", 3)) * 24
    max_delay_hours = int(policy.get("verification_delay_days_max", 7)) * 24
    candidates = list(
        Intervention.objects.filter(
            user=user,
            concept=concept,
            memory_epoch=int(user.memory_epoch),
            status__in=(Intervention.Status.ACCEPTED, Intervention.Status.COMPLETED),
        )
    )
    if not candidates:
        return []

    updates: list[dict[str, Any]] = []
    post_score = _primary_score(state)
    sorted_evidences = sorted(valid_evidences, key=lambda ev: ev.occurred_at)

    for iv in candidates:
        # Items already seen BEFORE intervention creation can NEVER verify transfer/recovery.
        prior_item_keys = {
            ev.item_key for ev in sorted_evidences if ev.occurred_at <= iv.created_at
        }
        unseen_post = [
            ev
            for ev in sorted_evidences
            if ev.occurred_at > iv.created_at
            and ev.item_key not in prior_item_keys
            and ev.outcome is not None
        ]
        if not unseen_post:
            continue

        # Stage 1: Independent unseen check (must pass before delayed recall gate opens).
        stage1_at = iv.unseen_verified_at
        stage1_item_keys: list[str] = list(iv.verification_item_keys or [])
        if stage1_at is None:
            passing_unseen = [ev for ev in unseen_post if float(ev.outcome or 0.0) >= 0.70]
            if passing_unseen:
                first_pass = passing_unseen[0]
                stage1_at = first_pass.occurred_at
                iv.unseen_verified_at = stage1_at
                iv.verification_due_at = stage1_at + timedelta(hours=min_delay_hours)
                if first_pass.item_key not in stage1_item_keys:
                    stage1_item_keys.append(first_pass.item_key)
                iv.verification_item_keys = stage1_item_keys[:5]
                iv.save(
                    update_fields=[
                        "unseen_verified_at",
                        "verification_due_at",
                        "verification_item_keys",
                        "updated_at",
                    ]
                )
                updates.append(
                    {
                        "intervention_id": str(iv.pk),
                        "outcome": "stage1_unseen_passed",
                        "unseen_verified_at": stage1_at.isoformat(),
                    }
                )
            else:
                failed_delayed = [
                    ev
                    for ev in unseen_post
                    if (ev.occurred_at - iv.created_at).total_seconds() >= min_delay_hours * 3600
                    and float(ev.outcome or 0.0) < 0.50
                ]
                if failed_delayed:
                    avg_fail = sum(float(ev.outcome or 0.0) for ev in failed_delayed) / len(
                        failed_delayed
                    )
                    delay_h = max(
                        1,
                        int(
                            (failed_delayed[0].occurred_at - iv.created_at).total_seconds() // 3600
                        ),
                    )
                    baseline = iv.baseline_score if iv.baseline_score is not None else 0.4
                    delta = round(
                        (post_score if post_score is not None else avg_fail) - baseline, 4
                    )
                    iv.remediation_attempt_count = int(iv.remediation_attempt_count) + 1
                    iv.status = Intervention.Status.FAILED_REMEDIATION
                    iv.post_score = post_score
                    iv.effectiveness_delta = delta
                    iv.verification_item_keys = [ev.item_key for ev in failed_delayed[:5]]
                    iv.save(
                        update_fields=[
                            "remediation_attempt_count",
                            "status",
                            "post_score",
                            "effectiveness_delta",
                            "verification_item_keys",
                            "updated_at",
                        ]
                    )
                    StrategyOutcomeRecord.objects.create(
                        user=user,
                        concept=concept,
                        activity_type=(
                            StrategyOutcomeRecord.ActivityType.PREREQUISITE_BRIDGE
                            if iv.intervention_type
                            == Intervention.InterventionType.PREREQUISITE_RECOVERY
                            else StrategyOutcomeRecord.ActivityType.PERSONAL_BUNDLE
                        ),
                        difficulty=failed_delayed[0].difficulty,
                        duration_minutes=int(iv.payload.get("estimated_minutes", 15)),
                        baseline_score=baseline,
                        delayed_recall_score=round(avg_fail, 4),
                        recall_gain=round(avg_fail - baseline, 4),
                        delay_hours=delay_h,
                        remediation_succeeded=False,
                        is_exposure_only=False,
                        memory_epoch=int(user.memory_epoch),
                        recorded_at=now,
                    )
                    updates.append(
                        {
                            "intervention_id": str(iv.pk),
                            "outcome": "failed_remediation",
                            "effectiveness_delta": delta,
                        }
                    )
                continue

        # Stage 2: 3-7 day delayed recall gate strictly AFTER Stage 1 (`unseen_verified_at`).
        # A 24-hour repeat (< 72h) NEVER satisfies Stage 2!
        delayed_stage2 = [
            ev
            for ev in unseen_post
            if ev.occurred_at > stage1_at
            and min_delay_hours * 3600
            <= (ev.occurred_at - stage1_at).total_seconds()
            <= max_delay_hours * 3600
        ]
        if not delayed_stage2:
            continue

        avg_unseen = sum(float(ev.outcome or 0.0) for ev in delayed_stage2) / len(delayed_stage2)
        delay_h = max(
            1,
            int((delayed_stage2[0].occurred_at - stage1_at).total_seconds() // 3600),
        )
        baseline = iv.baseline_score if iv.baseline_score is not None else 0.4
        delta = round((post_score if post_score is not None else avg_unseen) - baseline, 4)
        combined_keys = list(dict.fromkeys(stage1_item_keys + [e.item_key for e in delayed_stage2]))

        if avg_unseen >= 0.70:
            iv.status = Intervention.Status.VERIFIED
            iv.post_score = post_score
            iv.effectiveness_delta = delta
            iv.verified_at = now
            iv.verification_item_keys = combined_keys[:5]
            iv.save(
                update_fields=[
                    "status",
                    "post_score",
                    "effectiveness_delta",
                    "verified_at",
                    "verification_item_keys",
                    "updated_at",
                ]
            )
            DiagnosticHypothesis.objects.filter(
                user=user, concept=concept, status=DiagnosticHypothesis.Status.ACTIVE
            ).update(status=DiagnosticHypothesis.Status.VERIFIED_RESOLVED, updated_at=now)
            StrategyOutcomeRecord.objects.create(
                user=user,
                concept=concept,
                activity_type=(
                    StrategyOutcomeRecord.ActivityType.PREREQUISITE_BRIDGE
                    if iv.intervention_type == Intervention.InterventionType.PREREQUISITE_RECOVERY
                    else StrategyOutcomeRecord.ActivityType.PERSONAL_BUNDLE
                ),
                difficulty=delayed_stage2[0].difficulty,
                duration_minutes=int(iv.payload.get("estimated_minutes", 15)),
                baseline_score=baseline,
                delayed_recall_score=round(avg_unseen, 4),
                recall_gain=round(avg_unseen - baseline, 4),
                delay_hours=delay_h,
                remediation_succeeded=True,
                is_exposure_only=False,
                memory_epoch=int(user.memory_epoch),
                recorded_at=now,
            )
            updates.append(
                {
                    "intervention_id": str(iv.pk),
                    "outcome": "verified",
                    "effectiveness_delta": delta,
                    "delay_hours": delay_h,
                }
            )
        elif avg_unseen < 0.50:
            iv.remediation_attempt_count = int(iv.remediation_attempt_count) + 1
            iv.status = Intervention.Status.FAILED_REMEDIATION
            iv.post_score = post_score
            iv.effectiveness_delta = delta
            iv.verification_item_keys = combined_keys[:5]
            iv.save(
                update_fields=[
                    "remediation_attempt_count",
                    "status",
                    "post_score",
                    "effectiveness_delta",
                    "verification_item_keys",
                    "updated_at",
                ]
            )
            StrategyOutcomeRecord.objects.create(
                user=user,
                concept=concept,
                activity_type=(
                    StrategyOutcomeRecord.ActivityType.PREREQUISITE_BRIDGE
                    if iv.intervention_type == Intervention.InterventionType.PREREQUISITE_RECOVERY
                    else StrategyOutcomeRecord.ActivityType.PERSONAL_BUNDLE
                ),
                difficulty=delayed_stage2[0].difficulty,
                duration_minutes=int(iv.payload.get("estimated_minutes", 15)),
                baseline_score=baseline,
                delayed_recall_score=round(avg_unseen, 4),
                recall_gain=round(avg_unseen - baseline, 4),
                delay_hours=delay_h,
                remediation_succeeded=False,
                is_exposure_only=False,
                memory_epoch=int(user.memory_epoch),
                recorded_at=now,
            )
            updates.append(
                {
                    "intervention_id": str(iv.pk),
                    "outcome": "failed_remediation",
                    "effectiveness_delta": delta,
                }
            )
    return updates


@transaction.atomic
def respond_to_intervention(
    *,
    user: User,
    intervention_id: UUID,
    action: str,
    snooze_hours: int = 24,
    now: datetime | None = None,
) -> Intervention:
    """Student autonomy control: accept, dismiss (48h cooldown), or snooze an intervention."""
    eval_now = now or timezone.now()
    policy, _ = get_active_decision_policy()
    dismissal_hours = max(1, int(policy.get("dismissal_cooldown_hours", 48)))

    locked_user = User.objects.select_for_update().get(pk=user.pk)
    if not _has_premium_entitlement(locked_user):
        raise PermissionError(
            "Full subscription (`content.premium`) is required for Smart Recovery recommendations."
        )
    iv = (
        Intervention.objects.select_for_update()
        .filter(pk=intervention_id, user=locked_user)
        .first()
    )
    if iv is None:
        raise LookupError("Intervention not found.")

    mutable_statuses = {
        Intervention.Status.PROPOSED,
        Intervention.Status.ACCEPTED,
        Intervention.Status.SNOOZED,
    }
    if iv.status not in mutable_statuses:
        raise ValueError(f"Cannot modify an intervention in '{iv.status}' status.")

    clean_action = str(action).strip().lower()
    if clean_action == "accept":
        iv.status = Intervention.Status.ACCEPTED
        iv.responded_at = eval_now
        iv.snoozed_until = None
    elif clean_action == "dismiss":
        iv.status = Intervention.Status.DISMISSED
        iv.responded_at = eval_now
        iv.cooldown_until = eval_now + timedelta(hours=dismissal_hours)
    elif clean_action == "snooze":
        hours = max(1, min(168, int(snooze_hours)))
        iv.status = Intervention.Status.SNOOZED
        iv.responded_at = eval_now
        iv.snoozed_until = eval_now + timedelta(hours=hours)
    elif clean_action == "complete":
        iv.status = Intervention.Status.COMPLETED
        iv.responded_at = eval_now
    else:
        raise ValueError("Action must be one of: accept, dismiss, snooze, complete.")

    iv.save(
        update_fields=[
            "status",
            "responded_at",
            "cooldown_until",
            "snoozed_until",
            "updated_at",
        ]
    )
    return iv


def run_decision_engine_for_user(
    *,
    user: User,
    limit: int = 20,
    now: datetime | None = None,
    bypass_flag: bool = False,
) -> list[dict[str, Any]]:
    """Evaluate a student's concept states deterministically and return evaluation results."""
    if not bypass_flag and not is_flag_enabled("smart_recovery_v1"):
        return []
    concept_ids = list(
        LearnerConceptState.objects.filter(user=user)
        .order_by("-recomputed_at")
        .values_list("concept_id", flat=True)[: max(1, min(int(limit), 100))]
    )
    results: list[dict[str, Any]] = []
    for cid in concept_ids:
        results.append(
            evaluate_concept_for_user(
                user=user,
                concept_id=cid,
                now=now,
                bypass_flag=bypass_flag,
            )
        )
    return results


def process_dirty_concepts_batch(
    *,
    batch_size: int = 50,
    max_seconds: float = 3.0,
    now: datetime | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Bounded scheduler consumer draining DirtyConceptQueue into the central DecisionEngine."""
    import time

    started = time.monotonic()
    if not force and not is_flag_enabled("smart_recovery_v1"):
        return {
            "enabled": False,
            "claimed": 0,
            "evaluated": 0,
            "elapsed_ms": 0.0,
        }

    eval_now = now or timezone.now()
    limit = max(1, int(batch_size))
    with transaction.atomic():
        rows = list(
            DirtyConceptQueue.objects.select_for_update(skip_locked=True)
            .filter(Q(locked_until__isnull=True) | Q(locked_until__lte=eval_now))
            .order_by("dirty_since", "id")[:limit]
        )
        ids = [r.pk for r in rows]
        if ids:
            DirtyConceptQueue.objects.filter(pk__in=ids).update(
                locked_until=eval_now + timedelta(seconds=60)
            )

    if not ids:
        return {"enabled": True, "claimed": 0, "evaluated": 0, "elapsed_ms": 0.0}

    claimed_rows = list(
        DirtyConceptQueue.objects.select_related("user").filter(pk__in=ids).order_by("dirty_since")
    )
    evaluated = 0
    done_ids: list[UUID] = []
    release_ids: list[UUID] = []
    for idx, row in enumerate(claimed_rows):
        if time.monotonic() - started >= max_seconds:
            release_ids = [r.pk for r in claimed_rows[idx:]]
            break
        try:
            evaluate_concept_for_user(
                user=row.user,
                concept_id=row.concept_id,
                now=eval_now,
                bypass_flag=force,
            )
            done_ids.append(row.pk)
            evaluated += 1
        except Exception:  # noqa: BLE001
            next_attempts = int(row.attempts) + 1
            if next_attempts >= 5:
                DirtyConceptQueue.objects.filter(pk=row.pk).delete()
                logger.error(
                    "DirtyConceptQueue row dropped after %d failed attempts",
                    next_attempts,
                    extra={"row_id": str(row.pk), "concept_id": str(row.concept_id)},
                )
            else:
                backoff_seconds = min(3600, 60 * (2 ** (next_attempts - 1)))
                DirtyConceptQueue.objects.filter(pk=row.pk).update(
                    attempts=next_attempts,
                    locked_until=eval_now + timedelta(seconds=backoff_seconds),
                )
                logger.exception(
                    "DirtyConceptQueue evaluation failed", extra={"row_id": str(row.pk)}
                )

    if done_ids:
        DirtyConceptQueue.objects.filter(pk__in=done_ids).delete()
    if release_ids:
        DirtyConceptQueue.objects.filter(pk__in=release_ids).update(locked_until=None)

    return {
        "enabled": True,
        "claimed": len(ids),
        "evaluated": evaluated,
        "elapsed_ms": round((time.monotonic() - started) * 1000.0, 2),
    }


# ---------------------------------------------------------------------------
# Adaptive Learning Strategy (Observational, Non-Causal, Rejects VARK Myths)
# ---------------------------------------------------------------------------


def record_strategy_outcome(
    *,
    user: User,
    concept_id: UUID,
    activity_type: str,
    difficulty: str = "medium",
    duration_minutes: int = 15,
    baseline_score: float | None = None,
    delayed_recall_score: float | None = None,
    delay_hours: int = 0,
    remediation_succeeded: bool | None = None,
    is_exposure_only: bool = False,
    student_preference_rating: int | None = None,
    recorded_at: datetime | None = None,
) -> StrategyOutcomeRecord:
    """Record an observational learning strategy outcome (exposure strictly separated from gain)."""
    recall_gain: float | None = None
    if (
        not is_exposure_only
        and baseline_score is not None
        and delayed_recall_score is not None
        and delay_hours >= 24
    ):
        recall_gain = round(float(delayed_recall_score) - float(baseline_score), 4)

    return StrategyOutcomeRecord.objects.create(
        user=user,
        concept_id=concept_id,
        activity_type=activity_type,
        difficulty=difficulty if difficulty in _DIFFICULTY_ADJUST else "medium",
        duration_minutes=max(1, min(240, int(duration_minutes))),
        baseline_score=baseline_score,
        delayed_recall_score=delayed_recall_score if not is_exposure_only else None,
        recall_gain=recall_gain,
        delay_hours=max(0, int(delay_hours)),
        remediation_succeeded=remediation_succeeded,
        is_exposure_only=bool(is_exposure_only),
        student_preference_rating=(
            max(-1, min(1, int(student_preference_rating)))
            if student_preference_rating is not None
            else None
        ),
        memory_epoch=int(user.memory_epoch),
        recorded_at=recorded_at or timezone.now(),
    )


def compute_adaptive_strategy_profile(*, user: User) -> dict[str, Any]:
    """Compute observational, reversible activity-effectiveness weights (explicitly non-VARK).

    Rules:
    - Excludes exposure-only records from recall gain (separates exposure from learning).
    - Adjusts recall gain by difficulty, duration (per 15 min), and baseline headroom.
    - Requires `sample_count >= min_samples` (default 4) before shifting any recommendation weight.
    - Explicitly rejects fixed learning-style / VARK labels and never claims causality.
    """
    policy, _ = get_active_decision_policy()
    min_samples = max(2, int(policy.get("strategy_min_samples", 4)))
    max_shift = min(0.30, max(0.05, float(policy.get("strategy_max_weight_shift", 0.25))))

    rows = list(
        StrategyOutcomeRecord.objects.filter(
            user=user,
            memory_epoch=int(user.memory_epoch),
        ).order_by("-recorded_at")[:500]
    )

    by_activity: dict[str, list[StrategyOutcomeRecord]] = {}
    exposure_only_count = 0
    for row in rows:
        if row.is_exposure_only:
            exposure_only_count += 1
            continue
        if row.recall_gain is None:
            continue
        by_activity.setdefault(row.activity_type, []).append(row)

    activities: list[dict[str, Any]] = []
    for act_type, act_rows in sorted(by_activity.items()):
        n = len(act_rows)
        adj_gains: list[float] = []
        raw_gains: list[float] = []
        successes = 0
        rem_total = 0
        pref_sum = 0
        pref_n = 0
        for r in act_rows:
            gain = float(r.recall_gain or 0.0)
            raw_gains.append(gain)
            diff_mult = _DIFFICULTY_ADJUST.get(r.difficulty, 1.0)
            dur_factor = 15.0 / max(5.0, min(60.0, float(r.duration_minutes)))
            headroom = max(0.25, 1.0 - float(r.baseline_score or 0.5))
            adj = (gain / headroom) * diff_mult * (0.5 + 0.5 * min(1.5, dur_factor))
            adj_gains.append(adj)
            if r.remediation_succeeded is not None:
                rem_total += 1
                if r.remediation_succeeded:
                    successes += 1
            if r.student_preference_rating is not None:
                pref_sum += int(r.student_preference_rating)
                pref_n += 1

        mean_raw = round(sum(raw_gains) / n, 4)
        mean_adj = round(sum(adj_gains) / n, 4)
        remediation_rate = round(successes / rem_total, 4) if rem_total > 0 else None
        pref_mean = round(pref_sum / pref_n, 2) if pref_n > 0 else None

        eligible = n >= min_samples
        if eligible:
            # Bounded reversible weight around 1.0 (e.g., 0.75..1.25).
            raw_shift = max(-max_shift, min(max_shift, mean_adj * 0.5))
            if pref_mean is not None:
                raw_shift = max(-max_shift, min(max_shift, raw_shift + pref_mean * 0.05))
            weight = round(1.0 + raw_shift, 3)
        else:
            weight = 1.0

        activities.append(
            {
                "activity_type": act_type,
                "sample_count": n,
                "min_samples_required": min_samples,
                "adjustment_active": eligible,
                "mean_delayed_recall_gain": mean_raw,
                "adjusted_effectiveness_index": mean_adj,
                "remediation_success_rate": remediation_rate,
                "preference_signal": pref_mean,
                "recommended_weight": weight,
            }
        )

    activities.sort(
        key=lambda item: (
            not item["adjustment_active"],
            -float(item["recommended_weight"]),
            -int(item["sample_count"]),
        )
    )
    active_count = sum(1 for a in activities if a["adjustment_active"])
    return {
        "methodology": "observational_delayed_recall_v1",
        "rejects_learning_styles_vark": True,
        "causal_claim": False,
        "reversible": True,
        "min_samples_required": min_samples,
        "exposure_only_records_excluded": exposure_only_count,
        "active_adjustments_count": active_count,
        "disclaimer_en": (
            "These signals summarize your observed delayed-recall outcomes by activity type "
            "(adjusted for difficulty, time, and starting mastery). They are observational "
            "correlations—not causal claims and never fixed 'learning styles' (VARK). "
            "You can reset them at any time."
        ),
        "disclaimer_ar": (
            "تلخّص هذه المؤشرات نتائج الاستدعاء المؤجّل المُلاحظة حسب نوع النشاط (مع مراعاة الصعوبة "
            "والمدة ومستوى البداية). هي مؤشرات رصدية غير سببية ولا تُصنّفك ضمن أنماط تعلّم ثابتة "
            "(VARK)، ويمكنك إعادة ضبطها في أي وقت."
        ),
        "activities": activities,
    }


def admin_p2_decision_analytics() -> dict[str, Any]:
    """Zero-PII aggregate Admin 3.0 monitoring for WP-04 Decision Engine & interventions."""
    by_status = {
        row["status"]: row["total"]
        for row in Intervention.objects.values("status").annotate(total=Count("id"))
    }
    by_type = {
        row["intervention_type"]: row["total"]
        for row in Intervention.objects.values("intervention_type").annotate(total=Count("id"))
    }
    decisions_by_type = {
        row["decision_type"]: row["total"]
        for row in LearningDecision.objects.values("decision_type").annotate(total=Count("id"))
    }
    eff = Intervention.objects.filter(effectiveness_delta__isnull=False).aggregate(
        avg_delta=Avg("effectiveness_delta"),
        verified_count=Count("id", filter=Q(status=Intervention.Status.VERIFIED)),
    )
    policy_cfg, policy_obj = get_active_decision_policy()
    return {
        "active_policy": {
            "id": str(policy_obj.pk) if policy_obj else None,
            "version_number": policy_obj.version_number if policy_obj else 0,
            "status": policy_obj.status if policy_obj else "default_builtin",
            "config": policy_cfg,
        },
        "dirty_concepts_pending": DirtyConceptQueue.objects.count(),
        "decisions_total": LearningDecision.objects.count(),
        "decisions_by_type": decisions_by_type,
        "interventions_total": Intervention.objects.count(),
        "interventions_by_status": by_status,
        "interventions_by_type": by_type,
        "verified_interventions_count": eff["verified_count"] or 0,
        "average_effectiveness_delta": (
            round(float(eff["avg_delta"]), 4) if eff["avg_delta"] is not None else None
        ),
        "escalated_to_quality_count": by_status.get(Intervention.Status.ESCALATED_QUALITY, 0),
    }
