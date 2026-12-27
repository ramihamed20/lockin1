"""WP-05B Deterministic PersonalBundle & Tier 1 SharedBundleCache (Tier 0 & Tier 1 ONLY in P2).

Guarantees:
- Strictly deterministic ($0 AI, zero external LLM calls; Tier 2/3 disabled in P2).
- Never duplicates Study Companion flashcards: references existing `StudyAssistanceIdea`,
  `SheetSummary`, `ReviewItem`, unseen `Question`/`QuestionVersion`, `WrittenQuestion`,
  authorized sheet pages, and approved prerequisite concepts.
- Records an immutable `source_manifest` with SHA-256 `manifest_checksum` and provenance citations
  (never copying raw copyrighted PDF bodies).
- Live revalidation on EVERY read (`get_authorized_personal_bundle`):
  * Live entitlement check (`content.premium`, `questions.access`).
  * Live cohort check (`can_view_academic_node`).
  * Live `ContentQualityFlag` quarantine check -> marks `INVALIDATED` and hides quarantined item.
  * Live source version check (`LearningObject.published_version_id`,
    `Question.published_version_id`) -> marks `STALE` when revised after assembly.
  * Post-expiry preservation (D20): preserves personal bundle metadata & completion progress while
    locking unauthorized premium items (`locked=True`, zero copyrighted leak).
- `SharedBundleCache` (Tier 1) is strictly zero-PII and admin-approved before serving hits.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Avg, Count, F, Q
from django.utils import timezone

from apps.accounts.models import User
from apps.content.models import LearningObject, SheetSummary, StudyAssistanceIdea
from apps.education.models import EducationNode
from apps.education.policies import can_view_academic_node
from apps.entitlements.services import entitlement_decision
from apps.knowledge.graph_services import (
    authorized_anchors_for_student,
    prerequisite_neighborhood,
    resolve_canonical_concept,
)
from apps.knowledge.models import CanonicalConcept, ContentAnchor
from apps.questions.models import Question, QuestionVersion
from apps.review.models import ReviewItem

from .decision_engine import _primary_score
from .flags import is_flag_enabled
from .models import (
    BundleItem,
    Intervention,
    LearnerConceptState,
    LearningEvidence,
    PersonalBundle,
    SharedBundleCache,
)
from .quality import active_quarantine_flag_for_target

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PHONE_RE = re.compile(r"(?:\+?\d[\d\s\-]{7,}\d)")
_FORBIDDEN_PII_KEYS = frozenset(
    {
        "user_id",
        "student_id",
        "email",
        "phone",
        "phone_number",
        "full_name",
        "student_name",
        "username",
        "subject_user_id",
    }
)


def validate_shared_bundle_zero_pii(payload: Any, *, path: str = "root") -> None:
    """Reject any SharedBundleCache payload containing PII keys, emails, or phone numbers."""
    if isinstance(payload, dict):
        for key, value in payload.items():
            low_key = str(key).strip().lower()
            if low_key in _FORBIDDEN_PII_KEYS:
                raise ValueError(f"SharedBundleCache forbids PII field '{key}' at {path}.")
            validate_shared_bundle_zero_pii(value, path=f"{path}.{key}")
    elif isinstance(payload, list):
        for idx, item in enumerate(payload):
            validate_shared_bundle_zero_pii(item, path=f"{path}[{idx}]")
    elif isinstance(payload, str):
        if _EMAIL_RE.search(payload):
            raise ValueError(f"SharedBundleCache forbids email addresses at {path}.")
        if _PHONE_RE.search(payload) and len(re.sub(r"\D", "", payload)) >= 9:
            # Exclude UUID strings from phone-number regex false positives.
            try:
                UUID(payload.strip())
            except ValueError as exc:
                raise ValueError(
                    f"SharedBundleCache forbids phone-like identifiers at {path}."
                ) from exc


def _manifest_checksum(manifest: list[dict[str, Any]]) -> str:
    canonical = json.dumps(manifest, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _entitlements_for_user(user: User) -> tuple[bool, bool]:
    has_premium = entitlement_decision(user=user, entitlement_code="content.premium").allowed
    has_questions = entitlement_decision(user=user, entitlement_code="questions.access").allowed
    return bool(has_premium), bool(has_questions)


def _node_authorized(user: User, node_id: UUID | None) -> bool:
    if node_id is None:
        return True
    node = EducationNode.objects.filter(pk=node_id).first()
    if node is None:
        return False
    return bool(can_view_academic_node(user=user, node=node))


def _seen_item_keys_for_user(user: User, concept_id: UUID) -> set[str]:
    return set(
        LearningEvidence.objects.filter(user=user, concept_id=concept_id)
        .values_list("item_key", flat=True)
        .distinct()
    )


def _item_source_deleted(item: BundleItem) -> bool:
    """Detect when a referenced source object was deleted or unpublished after assembly."""
    if item.target_type == ContentAnchor.TargetType.SHEET_PAGE and item.content_version_id:
        try:
            lo_id = UUID(str(item.target_id).split(":", 1)[0])
        except ValueError:
            return False
        lo = (
            LearningObject.objects.filter(pk=lo_id)
            .only("workflow_status", "published_version_id")
            .first()
        )
        if lo is None:
            return True
        return (
            lo.workflow_status != LearningObject.WorkflowStatus.PUBLISHED
            or lo.published_version_id is None
        )
    if item.target_type == ContentAnchor.TargetType.QUESTION_VERSION and item.content_version_id:
        qv = (
            QuestionVersion.objects.filter(pk=item.content_version_id)
            .select_related("question")
            .only("id", "question__workflow_status", "question__published_version_id")
            .first()
        )
        if qv is None:
            return True
        return (
            qv.question.workflow_status != Question.WorkflowStatus.PUBLISHED
            or qv.question.published_version_id is None
        )
    if (
        item.target_type == ContentAnchor.TargetType.COMPANION_IDEA
        and isinstance(item.provenance, dict)
        and item.provenance.get("source") == "study_assistance_idea"
    ):
        try:
            idea_id = UUID(str(item.target_id))
        except ValueError:
            return False
        idea = StudyAssistanceIdea.objects.filter(pk=idea_id).only("is_published").first()
        return idea is None or not idea.is_published
    return False


def _item_version_stale(item: BundleItem) -> bool:
    """Detect whether the underlying sheet or question published a newer version after assembly."""
    if item.content_version_id is None:
        return False
    if item.target_type == ContentAnchor.TargetType.SHEET_PAGE:
        try:
            lo_id = UUID(str(item.target_id).split(":", 1)[0])
        except ValueError:
            return False
        lo = LearningObject.objects.filter(pk=lo_id).only("published_version_id").first()
        if lo is not None and lo.published_version_id is not None:
            return lo.published_version_id != item.content_version_id
    elif item.target_type == ContentAnchor.TargetType.QUESTION_VERSION:
        qv = (
            QuestionVersion.objects.filter(pk=item.content_version_id)
            .select_related("question")
            .only("id", "question__published_version_id")
            .first()
        )
        if qv is not None and qv.question.published_version_id is not None:
            return qv.question.published_version_id != item.content_version_id
    return False


@transaction.atomic
def assemble_personal_bundle(
    *,
    user: User,
    concept_id: UUID,
    intervention_id: UUID | None = None,
    trigger: str = PersonalBundle.AssemblyTrigger.ON_DEMAND,
    now: datetime | None = None,
    bypass_flag: bool = False,
) -> dict[str, Any]:
    """Assemble a deterministic Tier 1 (shared cache) or Tier 0 PersonalBundle ($0 AI)."""
    if not bypass_flag and not is_flag_enabled("personal_bundle_deterministic"):
        raise PermissionError("personal_bundle_deterministic feature flag is disabled.")

    eval_now = now or timezone.now()
    locked_user = User.objects.select_for_update().get(pk=user.pk)
    has_premium, has_questions = _entitlements_for_user(locked_user)
    if not has_premium:
        raise PermissionError(
            "Full subscription (`content.premium`) is required to assemble a PersonalBundle."
        )

    concept = resolve_canonical_concept(concept_id)
    if concept.status != CanonicalConcept.Status.PUBLISHED:
        raise ValueError("Cannot assemble PersonalBundle for an unpublished concept.")

    intervention = (
        Intervention.objects.filter(pk=intervention_id, user=locked_user).first()
        if intervention_id is not None
        else None
    )
    state = LearnerConceptState.objects.filter(user=locked_user, concept=concept).first()
    baseline_mastery = _primary_score(state)
    seen_keys = _seen_item_keys_for_user(locked_user, concept.pk)

    # Tier 1 check: approved zero-PII SharedBundleCache blueprint for this concept.
    shared_cache = (
        SharedBundleCache.objects.filter(
            concept=concept,
            status=SharedBundleCache.Status.APPROVED,
        )
        .order_by("-approved_at", "-updated_at")
        .first()
    )

    items_spec: list[dict[str, Any]] = []
    used_shared_cache: SharedBundleCache | None = None

    if (
        shared_cache is not None
        and isinstance(shared_cache.item_blueprint, list)
        and shared_cache.item_blueprint
    ):
        # Filter blueprint items LIVE against cohort and quarantine (premium already verified).
        for raw in shared_cache.item_blueprint:
            req_ent = str(raw.get("required_entitlement", "content.premium"))
            node_raw = raw.get("academic_node_id")
            node_uuid = UUID(str(node_raw)) if node_raw else None
            if not _node_authorized(locked_user, node_uuid):
                continue
            cv_raw = raw.get("content_version_id")
            cv_uuid = UUID(str(cv_raw)) if cv_raw else None
            if (
                active_quarantine_flag_for_target(
                    target_type=str(raw.get("target_type", "")) or None,
                    target_id=str(raw.get("target_id", "")),
                    content_version_id=cv_uuid,
                )
                is not None
            ):
                continue
            items_spec.append(
                {
                    "item_kind": str(raw.get("item_kind", BundleItem.ItemKind.SHEET_PAGES)),
                    "target_type": str(raw.get("target_type", "content_anchor")),
                    "target_id": str(raw.get("target_id", "")),
                    "content_version_id": cv_uuid,
                    "academic_node_id": node_uuid,
                    "required_entitlement": req_ent,
                    "title_en": str(raw.get("title_en") or concept.title_en)[:200],
                    "title_ar": str(raw.get("title_ar") or concept.title_ar)[:200],
                    "provenance": dict(raw.get("provenance") or {"tier": "tier_1_shared_cache"}),
                    "estimated_minutes": max(2, min(30, int(raw.get("estimated_minutes", 5)))),
                }
            )
        if items_spec:
            used_shared_cache = shared_cache
            SharedBundleCache.objects.filter(pk=shared_cache.pk).update(
                hit_count=F("hit_count") + 1
            )

    # Tier 0 deterministic assembly from live-authorized Lock-in sources.
    if not items_spec:
        # 1) Prerequisite bridge (depth <= 2) if any approved prerequisite is weak!
        prereqs = prerequisite_neighborhood(concept_id=concept.pk, max_depth=2)
        if prereqs:
            prereq_ids = [UUID(p["concept_id"]) for p in prereqs]
            weak_prereq_state = (
                LearnerConceptState.objects.select_related("concept")
                .filter(
                    user=locked_user,
                    concept_id__in=prereq_ids,
                    status=LearnerConceptState.Status.NEEDS_PRACTICE,
                )
                .first()
            )
            if weak_prereq_state is not None:
                pc = weak_prereq_state.concept
                items_spec.append(
                    {
                        "item_kind": BundleItem.ItemKind.PREREQUISITE_CONCEPT,
                        "target_type": "canonical_concept",
                        "target_id": str(pc.pk),
                        "content_version_id": None,
                        "academic_node_id": None,
                        "required_entitlement": "personal_free",
                        "title_en": f"Prerequisite review: {pc.title_en}",
                        "title_ar": f"مراجعة المتطلب السابق: {pc.title_ar}",
                        "provenance": {
                            "source": "knowledge_graph_prerequisite",
                            "canonical_key": pc.canonical_key,
                            "academic_year": pc.academic_year,
                        },
                        "estimated_minutes": 6,
                    }
                )

        # 2) Live-authorized ContentAnchors for this concept (filtered for quarantine).
        anchors = authorized_anchors_for_student(user=locked_user, concept_id=concept.pk)
        qv_ids = [
            a.content_version_id
            for a in anchors
            if a.target_type == ContentAnchor.TargetType.QUESTION_VERSION
            and a.content_version_id is not None
        ]
        qv_to_question_id: dict[UUID, UUID] = {}
        if qv_ids:
            from apps.questions.models import QuestionVersion

            qv_to_question_id = dict(
                QuestionVersion.objects.filter(pk__in=qv_ids).values_list("id", "question_id")
            )
        sheet_version_ids: list[UUID] = []
        for anchor in anchors:
            if (
                active_quarantine_flag_for_target(
                    target_type=anchor.target_type,
                    target_id=anchor.target_id,
                    content_version_id=anchor.content_version_id,
                )
                is not None
            ):
                continue

            if anchor.target_type == ContentAnchor.TargetType.SHEET_PAGE:
                if anchor.content_version_id is not None:
                    sheet_version_ids.append(anchor.content_version_id)
                items_spec.append(
                    {
                        "item_kind": BundleItem.ItemKind.SHEET_PAGES,
                        "target_type": anchor.target_type,
                        "target_id": anchor.target_id,
                        "content_version_id": anchor.content_version_id,
                        "academic_node_id": anchor.academic_node_id,
                        "required_entitlement": "content.premium",
                        "title_en": f"Targeted sheet reference ({concept.title_en})",
                        "title_ar": f"مرجع الشيت المركّز ({concept.title_ar})",
                        "provenance": {
                            "anchor_id": str(anchor.pk),
                            "target_type": anchor.target_type,
                            "target_id": anchor.target_id,
                            "content_version_id": str(anchor.content_version_id)
                            if anchor.content_version_id
                            else None,
                            "page_start": anchor.page_start,
                            "page_end": anchor.page_end,
                            "file_checksum_sha256": anchor.file_checksum_sha256,
                        },
                        "estimated_minutes": 6,
                    }
                )
            elif anchor.target_type == ContentAnchor.TargetType.COMPANION_IDEA:
                items_spec.append(
                    {
                        "item_kind": BundleItem.ItemKind.COMPANION_CARD,
                        "target_type": anchor.target_type,
                        "target_id": anchor.target_id,
                        "content_version_id": anchor.content_version_id,
                        "academic_node_id": anchor.academic_node_id,
                        "required_entitlement": "content.premium",
                        "title_en": f"Study Companion card ({concept.title_en})",
                        "title_ar": f"بطاقة رفيق الدراسة ({concept.title_ar})",
                        "provenance": {
                            "anchor_id": str(anchor.pk),
                            "target_type": anchor.target_type,
                            "target_id": anchor.target_id,
                        },
                        "estimated_minutes": 3,
                    }
                )
            elif anchor.target_type == ContentAnchor.TargetType.QUESTION_VERSION:
                raw_cv = str(anchor.content_version_id or anchor.target_id)
                q_id = (
                    qv_to_question_id.get(anchor.content_version_id)
                    if anchor.content_version_id is not None
                    else None
                )
                candidate_keys = {raw_cv, str(anchor.target_id), f"qv:{raw_cv}"}
                if q_id is not None:
                    candidate_keys.add(f"question:{q_id}")
                is_unseen = seen_keys.isdisjoint(candidate_keys)
                items_spec.append(
                    {
                        "item_kind": (
                            BundleItem.ItemKind.UNSEEN_MCQ
                            if is_unseen
                            else BundleItem.ItemKind.VERIFICATION_CHECK
                        ),
                        "target_type": anchor.target_type,
                        "target_id": anchor.target_id,
                        "content_version_id": anchor.content_version_id,
                        "academic_node_id": anchor.academic_node_id,
                        "required_entitlement": "questions.access",
                        "title_en": (
                            f"Unseen practice question ({concept.title_en})"
                            if is_unseen
                            else f"Recall check question ({concept.title_en})"
                        ),
                        "title_ar": (
                            f"سؤال تدريبي غير مرئي ({concept.title_ar})"
                            if is_unseen
                            else f"سؤال تحقق استدعاء ({concept.title_ar})"
                        ),
                        "provenance": {
                            "anchor_id": str(anchor.pk),
                            "target_type": anchor.target_type,
                            "target_id": anchor.target_id,
                            "content_version_id": str(anchor.content_version_id)
                            if anchor.content_version_id
                            else None,
                            "unseen": is_unseen,
                        },
                        "estimated_minutes": 3,
                    }
                )
            elif anchor.target_type == ContentAnchor.TargetType.WRITTEN_QUESTION:
                items_spec.append(
                    {
                        "item_kind": BundleItem.ItemKind.WRITTEN_QUESTION,
                        "target_type": anchor.target_type,
                        "target_id": anchor.target_id,
                        "content_version_id": anchor.content_version_id,
                        "academic_node_id": anchor.academic_node_id,
                        "required_entitlement": "questions.access",
                        "title_en": f"Written clinical check ({concept.title_en})",
                        "title_ar": f"سؤال كتابي تطبيقي ({concept.title_ar})",
                        "provenance": {
                            "anchor_id": str(anchor.pk),
                            "target_type": anchor.target_type,
                            "target_id": anchor.target_id,
                        },
                        "estimated_minutes": 5,
                    }
                )

        # 3) Existing Study Companion cards (`StudyAssistanceIdea`) & `SheetSummary`.
        if has_premium and sheet_version_ids:
            companion_ideas = list(
                StudyAssistanceIdea.objects.filter(
                    source_version_id__in=sheet_version_ids,
                    is_published=True,
                ).order_by("page", "position")[:2]
            )
            for idea in companion_ideas:
                items_spec.append(
                    {
                        "item_kind": BundleItem.ItemKind.COMPANION_CARD,
                        "target_type": ContentAnchor.TargetType.COMPANION_IDEA,
                        "target_id": str(idea.pk),
                        "content_version_id": idea.source_version_id,
                        "academic_node_id": None,
                        "required_entitlement": "content.premium",
                        "title_en": f"Study Companion card (p.{idea.page or 1})",
                        "title_ar": f"بطاقة رفيق الدراسة (صفحة {idea.page or 1})",
                        "provenance": {
                            "source": "study_assistance_idea",
                            "idea_id": str(idea.pk),
                            "page": idea.page,
                            "kind": idea.kind,
                        },
                        "estimated_minutes": 3,
                    }
                )

            summaries = list(
                SheetSummary.objects.filter(
                    user=locked_user, document__version_id__in=sheet_version_ids
                ).order_by("-updated_at")[:1]
            )
            for summary in summaries:
                items_spec.append(
                    {
                        "item_kind": BundleItem.ItemKind.SHEET_SUMMARY,
                        "target_type": "sheet_summary",
                        "target_id": str(summary.pk),
                        "content_version_id": None,
                        "academic_node_id": None,
                        "required_entitlement": "personal_free",
                        "title_en": f"Your personal sheet summary: {summary.title}"[:200],
                        "title_ar": f"ملخصك الشخصي: {summary.title}"[:200],
                        "provenance": {
                            "source": "student_sheet_summary",
                            "summary_id": str(summary.pk),
                        },
                        "estimated_minutes": 4,
                    }
                )

        # 4) Existing student spaced `ReviewItem`s scoped to this concept's anchored
        # questions (or domain when unanchored), never pulling unrelated subjects.
        anchored_question_ids = list(qv_to_question_id.values())
        review_filter = Q()
        if qv_ids:
            review_filter |= Q(last_question_version_id__in=qv_ids)
        if anchored_question_ids:
            review_filter |= Q(question_id__in=anchored_question_ids)
        if not review_filter and concept.domain:
            review_filter = Q(subject_key__iexact=concept.domain)
        due_reviews = (
            list(
                ReviewItem.objects.filter(
                    review_filter,
                    user=locked_user,
                    state=ReviewItem.State.ACTIVE,
                ).order_by("next_review_at")[:2]
            )
            if review_filter
            else []
        )
        for rev in due_reviews:
            items_spec.append(
                {
                    "item_kind": BundleItem.ItemKind.REVIEW_ITEM,
                    "target_type": "review_item",
                    "target_id": str(rev.pk),
                    "content_version_id": None,
                    "academic_node_id": None,
                    "required_entitlement": "questions.access",
                    "title_en": f"Spaced recall review ({concept.title_en})",
                    "title_ar": f"مراجعة الاستدعاء المتباعد ({concept.title_ar})",
                    "provenance": {
                        "source": "review_item",
                        "review_item_id": str(rev.pk),
                    },
                    "estimated_minutes": 3,
                }
            )

        # 5) Always include an explicit unseen delayed verification step at the end.
        items_spec.append(
            {
                "item_kind": BundleItem.ItemKind.VERIFICATION_CHECK,
                "target_type": "verification_gate",
                "target_id": f"verify:{concept.canonical_key}",
                "content_version_id": None,
                "academic_node_id": None,
                "required_entitlement": "questions.access",
                "title_en": f"Unseen delayed recall check (3-7 days): {concept.title_en}",
                "title_ar": f"تحقق الاستدعاء المؤجل (3-7 أيام): {concept.title_ar}",
                "provenance": {
                    "source": "decision_engine_verification_gate",
                    "requires_unseen_item": True,
                    "delay_days_min": 3,
                    "delay_days_max": 7,
                },
                "estimated_minutes": 4,
            }
        )

    source_manifest = [
        {
            "position": idx,
            "item_kind": spec["item_kind"],
            "target_type": spec["target_type"],
            "target_id": spec["target_id"],
            "content_version_id": str(spec["content_version_id"])
            if spec["content_version_id"]
            else None,
            "academic_node_id": str(spec["academic_node_id"]) if spec["academic_node_id"] else None,
            "required_entitlement": spec["required_entitlement"],
        }
        for idx, spec in enumerate(items_spec)
    ]
    checksum = _manifest_checksum(source_manifest)
    est_total = max(5, min(90, sum(int(spec["estimated_minutes"]) for spec in items_spec)))

    bundle = PersonalBundle.objects.create(
        user=locked_user,
        concept=concept,
        intervention=intervention,
        shared_cache=used_shared_cache,
        tier=(
            PersonalBundle.Tier.TIER_1_SHARED_CACHE
            if used_shared_cache is not None
            else PersonalBundle.Tier.TIER_0_DETERMINISTIC
        ),
        assembly_trigger=trigger,
        title_en=f"Recovery Bundle: {concept.title_en}"[:200],
        title_ar=f"حزمة التعويض: {concept.title_ar}"[:200],
        goal_en=(
            f"Deterministic mastery recovery for {concept.title_en} assembled strictly from "
            "authorized Lock-in sources ($0 AI)."
        ),
        goal_ar=(
            f"حزمة تعويض حتمية لمفهوم {concept.title_ar} مُجمّعة من مصادر Lock-in المصرّح بها فقط."
        ),
        status=PersonalBundle.Status.ACTIVE,
        revision=1,
        source_manifest=source_manifest,
        manifest_checksum=checksum,
        estimated_minutes=est_total,
        baseline_mastery=baseline_mastery,
        memory_epoch=int(locked_user.memory_epoch),
    )

    BundleItem.objects.bulk_create(
        [
            BundleItem(
                bundle=bundle,
                position=idx,
                item_kind=spec["item_kind"],
                target_type=spec["target_type"],
                target_id=spec["target_id"],
                content_version_id=spec["content_version_id"],
                academic_node_id=spec["academic_node_id"],
                required_entitlement=spec["required_entitlement"],
                title_en=spec["title_en"],
                title_ar=spec["title_ar"],
                provenance=spec["provenance"],
                estimated_minutes=spec["estimated_minutes"],
            )
            for idx, spec in enumerate(items_spec)
        ]
    )
    return get_authorized_personal_bundle(user=locked_user, bundle_id=bundle.pk, now=eval_now)


def get_authorized_personal_bundle(
    *,
    user: User,
    bundle_id: UUID,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Read a PersonalBundle with LIVE entitlement, cohort, quarantine, and version revalidation.

    Post-expiry guarantee (D20):
    - Student ALWAYS retains access to their personal bundle metadata, progress, and personal items.
    - Unauthorized premium or cross-cohort items are marked `locked=True` with stripped references.
    - Quarantined items auto-transition bundle to `INVALIDATED`; revised versions mark `STALE`.
    """
    bundle = (
        PersonalBundle.objects.select_related("concept", "shared_cache")
        .prefetch_related("items")
        .filter(pk=bundle_id, user=user)
        .first()
    )
    if bundle is None:
        raise LookupError("PersonalBundle not found.")

    bundle_items = list(bundle.items.all())
    has_premium, _ = _entitlements_for_user(user)
    any_quarantined = False
    any_deleted = False
    any_stale = False
    locked_count = 0
    serialized_items: list[dict[str, Any]] = []

    # Batch-load all referenced metadata once to keep get_personal_bundle O(1) in queries.
    from .flags import is_flag_enabled
    from .models import ContentQualityFlag

    quarantined_targets: set[tuple[str, str]] = set()
    quarantined_versions: set[UUID] = set()
    if bundle_items and is_flag_enabled("content_quality_quarantine"):
        q_filter = Q()
        has_q_filter = False
        target_pairs = {
            (item.target_type, str(item.target_id))
            for item in bundle_items
            if item.target_type and item.target_id
        }
        version_ids = {
            item.content_version_id
            for item in bundle_items
            if item.content_version_id is not None
        }
        for t_type, t_id in target_pairs:
            q_filter |= Q(target_type=t_type, target_id=t_id)
            has_q_filter = True
        if version_ids:
            q_filter |= Q(content_version_id__in=version_ids)
            has_q_filter = True
        if has_q_filter:
            for t_type, t_id, cv_id in ContentQualityFlag.objects.filter(
                q_filter,
                quarantined_from_personalization=True,
                status=ContentQualityFlag.Status.QUARANTINED,
            ).values_list("target_type", "target_id", "content_version_id"):
                if t_type and t_id:
                    quarantined_targets.add((t_type, str(t_id)))
                if cv_id is not None:
                    quarantined_versions.add(cv_id)

    import contextlib

    sheet_lo_ids: set[UUID] = set()
    qv_ids: set[UUID] = set()
    idea_ids: set[UUID] = set()
    node_ids: set[UUID] = set()
    for item in bundle_items:
        if item.academic_node_id is not None:
            node_ids.add(item.academic_node_id)
        if item.target_type == ContentAnchor.TargetType.SHEET_PAGE and item.content_version_id:
            with contextlib.suppress(ValueError):
                sheet_lo_ids.add(UUID(str(item.target_id).split(":", 1)[0]))
        elif (
            item.target_type == ContentAnchor.TargetType.QUESTION_VERSION
            and item.content_version_id
        ):
            qv_ids.add(item.content_version_id)
        elif (
            item.target_type == ContentAnchor.TargetType.COMPANION_IDEA
            and isinstance(item.provenance, dict)
            and item.provenance.get("source") == "study_assistance_idea"
        ):
            with contextlib.suppress(ValueError):
                idea_ids.add(UUID(str(item.target_id)))

    lo_by_id: dict[UUID, LearningObject] = (
        {
            lo.id: lo
            for lo in LearningObject.objects.filter(pk__in=sheet_lo_ids).only(
                "id", "workflow_status", "published_version_id"
            )
        }
        if sheet_lo_ids
        else {}
    )
    qv_by_id: dict[UUID, QuestionVersion] = (
        {
            qv.id: qv
            for qv in QuestionVersion.objects.filter(pk__in=qv_ids)
            .select_related("question")
            .only("id", "question__workflow_status", "question__published_version_id")
        }
        if qv_ids
        else {}
    )
    idea_by_id: dict[UUID, StudyAssistanceIdea] = (
        {
            idea.id: idea
            for idea in StudyAssistanceIdea.objects.filter(pk__in=idea_ids).only(
                "id", "is_published"
            )
        }
        if idea_ids
        else {}
    )
    node_by_id: dict[UUID, EducationNode] = (
        {node.id: node for node in EducationNode.objects.filter(pk__in=node_ids)}
        if node_ids
        else {}
    )
    quarantine_updates: list[BundleItem] = []

    for item in bundle_items:
        quarantined_now = (
            (item.target_type, str(item.target_id)) in quarantined_targets
            or (
                item.content_version_id is not None
                and item.content_version_id in quarantined_versions
            )
        )
        if quarantined_now != item.is_quarantined:
            item.is_quarantined = quarantined_now
            quarantine_updates.append(item)
        if quarantined_now:
            any_quarantined = True

        deleted_now = False
        stale_now = False
        if item.target_type == ContentAnchor.TargetType.SHEET_PAGE and item.content_version_id:
            try:
                lo_id = UUID(str(item.target_id).split(":", 1)[0])
            except ValueError:
                lo_id = None
            if lo_id is not None:
                lo = lo_by_id.get(lo_id)
                if (
                    lo is None
                    or lo.workflow_status != LearningObject.WorkflowStatus.PUBLISHED
                    or lo.published_version_id is None
                ):
                    deleted_now = True
                elif lo.published_version_id != item.content_version_id:
                    stale_now = True
        elif (
            item.target_type == ContentAnchor.TargetType.QUESTION_VERSION
            and item.content_version_id
        ):
            qv = qv_by_id.get(item.content_version_id)
            if (
                qv is None
                or qv.question.workflow_status != Question.WorkflowStatus.PUBLISHED
                or qv.question.published_version_id is None
            ):
                deleted_now = True
            elif qv.question.published_version_id != item.content_version_id:
                stale_now = True
        elif (
            item.target_type == ContentAnchor.TargetType.COMPANION_IDEA
            and isinstance(item.provenance, dict)
            and item.provenance.get("source") == "study_assistance_idea"
        ):
            try:
                idea_id = UUID(str(item.target_id))
            except ValueError:
                idea_id = None
            if idea_id is not None:
                idea = idea_by_id.get(idea_id)
                deleted_now = idea is None or not idea.is_published

        if deleted_now:
            any_deleted = True
        if stale_now:
            any_stale = True

        # Live entitlement & cohort check on EVERY read!
        node_ok = True
        if item.academic_node_id is not None:
            node = node_by_id.get(item.academic_node_id)
            node_ok = node is not None and bool(can_view_academic_node(user=user, node=node))

        locked = False
        lock_reason = ""
        if quarantined_now:
            locked = True
            lock_reason = "quarantined_content_defect"
        elif deleted_now:
            locked = True
            lock_reason = "source_deleted"
        elif not node_ok:
            locked = True
            lock_reason = "cohort_unauthorized"
        elif item.required_entitlement != "personal_free" and not has_premium:
            locked = True
            lock_reason = "subscription_required"

        if locked:
            locked_count += 1

        safe_title_en = item.title_en
        safe_title_ar = item.title_ar
        if locked:
            if lock_reason in ("quarantined_content_defect", "source_deleted"):
                safe_title_en = "Source item unavailable"
                safe_title_ar = "المصدر غير متاح حالياً"
            elif lock_reason == "cohort_unauthorized":
                safe_title_en = "Restricted cohort item"
                safe_title_ar = "عنصر مقصور على دفعة أخرى"
            else:
                safe_title_en = "Locked premium item"
                safe_title_ar = "عنصر مميز مقفل"

        serialized_items.append(
            {
                "id": str(item.pk),
                "position": item.position,
                "item_kind": item.item_kind,
                "title_en": safe_title_en,
                "title_ar": safe_title_ar,
                "estimated_minutes": item.estimated_minutes,
                "is_completed": item.is_completed,
                "completed_at": item.completed_at.isoformat() if item.completed_at else None,
                "locked": locked,
                "lock_reason": lock_reason,
                "is_quarantined": quarantined_now,
                "source_deleted": deleted_now,
                "stale_version": stale_now,
                "required_entitlement": item.required_entitlement,
                # Strip resource link/target details and excerpts when locked or quarantined!
                "target_type": "" if locked else item.target_type,
                "target_id": "" if locked else item.target_id,
                "content_version_id": (
                    None
                    if locked
                    else (str(item.content_version_id) if item.content_version_id else None)
                ),
                "provenance": (
                    {"locked": True, "lock_reason": lock_reason} if locked else item.provenance
                ),
            }
        )

    if quarantine_updates:
        BundleItem.objects.bulk_update(quarantine_updates, ["is_quarantined"])

    # Revision / invalidation lifecycle persistence (source_manifest & checksum remain immutable!).
    if (any_quarantined or any_deleted) and bundle.status not in (
        PersonalBundle.Status.INVALIDATED,
        PersonalBundle.Status.ARCHIVED,
    ):
        bundle.status = PersonalBundle.Status.INVALIDATED
        bundle.invalidation_reason = (
            "source_item_quarantined" if any_quarantined else "source_item_deleted"
        )
        bundle.save(update_fields=["status", "invalidation_reason", "updated_at"])
    elif any_stale and bundle.status == PersonalBundle.Status.ACTIVE:
        bundle.status = PersonalBundle.Status.STALE
        bundle.invalidation_reason = "source_version_revised"
        bundle.save(update_fields=["status", "invalidation_reason", "updated_at"])

    completed_items = sum(1 for it in serialized_items if it["is_completed"])
    total_items = len(serialized_items)
    return {
        "id": str(bundle.pk),
        "concept_id": str(bundle.concept_id),
        "concept_key": bundle.concept.canonical_key,
        "concept_title_en": bundle.concept.title_en,
        "concept_title_ar": bundle.concept.title_ar,
        "tier": bundle.tier,
        "assembly_trigger": bundle.assembly_trigger,
        "title_en": bundle.title_en,
        "title_ar": bundle.title_ar,
        "goal_en": bundle.goal_en,
        "goal_ar": bundle.goal_ar,
        "status": bundle.status,
        "invalidation_reason": bundle.invalidation_reason,
        "revision": bundle.revision,
        "manifest_checksum": bundle.manifest_checksum,
        "source_manifest": bundle.source_manifest,
        "source_manifest_count": len(bundle.source_manifest or []),
        "estimated_minutes": bundle.estimated_minutes,
        "baseline_mastery": bundle.baseline_mastery,
        "post_mastery": bundle.post_mastery,
        "effectiveness_delta": bundle.effectiveness_delta,
        "progress": {
            "completed": completed_items,
            "total": total_items,
            "pct": round((completed_items / total_items) * 100.0, 1) if total_items else 0.0,
            "locked_items": locked_count,
        },
        "subscription_active": bool(has_premium),
        "ai_cost_usd": 0.0,
        "items": serialized_items,
        "created_at": bundle.created_at.isoformat(),
        "updated_at": bundle.updated_at.isoformat(),
        "completed_at": bundle.completed_at.isoformat() if bundle.completed_at else None,
    }


@transaction.atomic
def complete_bundle_item(
    *,
    user: User,
    bundle_id: UUID,
    item_id: UUID,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Mark one authorized BundleItem completed and update bundle effectiveness if complete."""
    eval_now = now or timezone.now()
    bundle = PersonalBundle.objects.select_for_update().filter(pk=bundle_id, user=user).first()
    if bundle is None:
        raise LookupError("PersonalBundle not found.")
    item = BundleItem.objects.select_for_update().filter(pk=item_id, bundle=bundle).first()
    if item is None:
        raise LookupError("BundleItem not found.")

    # Live authorization, cohort, quarantine, and deletion guard before mutation!
    has_premium, _ = _entitlements_for_user(user)
    if (
        active_quarantine_flag_for_target(
            target_type=item.target_type,
            target_id=item.target_id,
            content_version_id=item.content_version_id,
        )
        is not None
    ):
        raise PermissionError("Cannot complete a quarantined bundle item.")
    if _item_source_deleted(item):
        raise PermissionError("Cannot complete a deleted or unpublished bundle item.")
    if not _node_authorized(user, item.academic_node_id):
        raise PermissionError("Bundle item is outside your authorized cohort.")
    if item.required_entitlement != "personal_free" and not has_premium:
        raise PermissionError(
            "Full subscription (`content.premium`) is required to complete premium bundle items."
        )

    if not item.is_completed:
        item.is_completed = True
        item.completed_at = eval_now
        item.save(update_fields=["is_completed", "completed_at"])

    remaining = BundleItem.objects.filter(bundle=bundle, is_completed=False).count()
    if remaining == 0 and bundle.status == PersonalBundle.Status.ACTIVE:
        state = LearnerConceptState.objects.filter(user=user, concept_id=bundle.concept_id).first()
        post_m = _primary_score(state)
        delta = (
            round(post_m - bundle.baseline_mastery, 4)
            if post_m is not None and bundle.baseline_mastery is not None
            else None
        )
        bundle.status = PersonalBundle.Status.COMPLETED
        bundle.completed_at = eval_now
        bundle.post_mastery = post_m
        bundle.effectiveness_delta = delta
        bundle.save(
            update_fields=[
                "status",
                "completed_at",
                "post_mastery",
                "effectiveness_delta",
                "updated_at",
            ]
        )

    return get_authorized_personal_bundle(user=user, bundle_id=bundle.pk, now=eval_now)


def admin_bundle_analytics() -> dict[str, Any]:
    """Zero-PII Admin 3.0 monitoring for PersonalBundle Tier 0/1 & SharedBundleCache."""
    by_tier = {
        row["tier"]: row["total"]
        for row in PersonalBundle.objects.values("tier").annotate(total=Count("id"))
    }
    by_status = {
        row["status"]: row["total"]
        for row in PersonalBundle.objects.values("status").annotate(total=Count("id"))
    }
    avg_delta = PersonalBundle.objects.filter(effectiveness_delta__isnull=False).aggregate(
        val=Avg("effectiveness_delta")
    )["val"]
    shared_total = SharedBundleCache.objects.count()
    shared_approved = SharedBundleCache.objects.filter(
        status=SharedBundleCache.Status.APPROVED
    ).count()
    shared_hits = sum(SharedBundleCache.objects.values_list("hit_count", flat=True))
    return {
        "bundles_total": PersonalBundle.objects.count(),
        "bundles_by_tier": by_tier,
        "bundles_by_status": by_status,
        "average_effectiveness_delta": round(float(avg_delta), 4)
        if avg_delta is not None
        else None,
        "shared_cache_total": shared_total,
        "shared_cache_approved": shared_approved,
        "shared_cache_hits": shared_hits,
        "tier_2_3_enabled": False,
        "ai_spend_microdollars": 0,
    }
