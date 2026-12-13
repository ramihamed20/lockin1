"""Educational Feature Integrations powered by the Unified AI Gateway (Free Tier only).

Preserves P0/P1/P2 deterministic behavior:
- Every function falls back cleanly to deterministic Lock-in Intelligence when Google AI
  is disabled, unconfigured, quota-exhausted, privacy-blocked, or degraded.
- Generated artifacts are ALWAYS stored as `AIGeneratedArtifact(validation_status='draft')`
  with full source provenance, model ID, prompt version, and `is_ai_generated=True`.
- Memory-epoch fencing prevents stale async writes after a student memory reset.
- Smart Search enforces strict cohort & published content authorization in PostgreSQL.
"""

from __future__ import annotations

import hashlib
import math
import re
from typing import Any
from uuid import UUID

from django.db import transaction
from django.db.models import Q, QuerySet, TextField
from django.db.models.functions import Cast
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.content.models import LearningObject, LearningObjectVersion, StudyAssistanceIdea
from apps.content.selectors import published_learning_objects
from apps.knowledge.models import CanonicalConcept, ContentAnchor
from apps.questions.models import QuestionVersion
from apps.questions.selectors import published_questions

from .ai_gateway import GatewayResult, invoke_ai
from .ai_models import AIGeneratedArtifact, ContentSemanticEmbedding
from .ai_privacy import PRIVACY_PUBLIC_CURRICULUM
from .models import LearnerMemoryProfile
from .privacy import get_or_create_memory_profile

PROMPT_VERSION_STARMO = "starmo_edu_v1"
PROMPT_VERSION_STARMO_SHEET = "starmo_sheet_chat_v1"
PROMPT_VERSION_GEN = "edu_gen_v1"
PROMPT_VERSION_DECISIONS = "kg_decisions_v1"


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na <= 0.0 or nb <= 0.0:
        return 0.0
    return round(dot / (na * nb), 4)


def _lexical_overlap_score(query: str, text: str) -> float:
    q_tokens = {t for t in re.findall(r"[\w\u0600-\u06FF]{2,}", query.lower())}
    t_tokens = {t for t in re.findall(r"[\w\u0600-\u06FF]{2,}", text.lower())}
    if not q_tokens or not t_tokens:
        return 0.0
    return round(len(q_tokens & t_tokens) / len(q_tokens), 4)


def _authorized_node_ids_for_user(user: User) -> set[UUID] | None:
    """Return authorized EducationNode IDs for cohort-isolated search (None = staff)."""
    if getattr(user, "is_staff", False) or getattr(user, "is_superuser", False):
        return None
    cohort = getattr(user, "cohort", None)
    if cohort is None or not cohort.is_active:
        return set()
    return set(cohort.content_nodes.values_list("id", flat=True))


# ---------------------------------------------------------------------------
# 1. Starmo & Starsea Grounded Bilingual Educational Assistance
# ---------------------------------------------------------------------------


def authorized_sheets(user: User) -> QuerySet[LearningObject]:
    sheets = published_learning_objects().prefetch_related(None)
    nodes = _authorized_node_ids_for_user(user)
    if nodes is not None:
        sheets = sheets.filter(published_version__academic_node_id__in=nodes)
    return sheets


def authorized_question_versions(user: User) -> QuerySet[QuestionVersion]:
    questions = published_questions(user=user)
    nodes = _authorized_node_ids_for_user(user)
    if nodes is not None:
        questions = questions.filter(published_version__academic_node_id__in=nodes)
    return QuestionVersion.objects.filter(pk__in=questions.values("published_version_id"))


def resolve_authorized_sheet_grounding(
    *,
    user: User,
    document_id: UUID | None,
    page: int | None = None,
) -> dict[str, Any] | None:
    """Return strictly non-PII curriculum grounding for an authorized sheet."""
    if document_id is None:
        return None
    lo = authorized_sheets(user).filter(pk=document_id).first()
    if lo is None or lo.published_version is None:
        return None
    version = lo.published_version

    cards_qs = StudyAssistanceIdea.objects.filter(source_version=version, is_published=True)
    cards: list[dict[str, Any]] = []
    if page is not None and page > 0:
        cards = list(
            cards_qs.filter(page=page)
            .order_by("position", "id")
            .values("page", "teaser", "question", "explanation")[:3]
        )
    if not cards:
        cards = list(
            cards_qs.order_by("page", "position", "id").values(
                "page", "teaser", "question", "explanation"
            )[:3]
        )
    return {
        "document_id": str(lo.pk),
        "title": str(version.title or "").strip(),
        "page": page if (page is not None and page > 0) else None,
        "cards": cards,
    }


def enhance_starmo_educational_reply(
    *,
    user: User,
    question_text: str,
    concept_title_en: str = "",
    concept_title_ar: str = "",
    language: str = "en",
    deterministic_fallback_text: str = "",
    companion_name: str = "Starmo",
    sheet_title: str = "",
    page_number: int | None = None,
    sheet_context: str = "",
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Optional zero-PII Google AI educational explanation for Starmo/Starsea."""
    clean_companion = "Starsea" if str(companion_name).strip().lower() == "starsea" else "Starmo"
    topic_label = sheet_title or (
        concept_title_ar if (language == "ar" and concept_title_ar) else concept_title_en
    )
    sys_inst = (
        f"You are {clean_companion}, an academic study companion for dentistry and medical "
        "students. Provide clear, friendly, concise academic study explanations in the "
        "student's language (Arabic or English; keep key medical/dental terms accurate). "
        "Never give clinical diagnosis, prescriptions, or patient treatment advice. "
        "Never invent citations or claim to be a teacher."
    )
    has_sheet_chat = bool(sheet_title or page_number or sheet_context or history)
    prompt_parts = [f"Language: {language}"]
    if sheet_title:
        page_label = f" (Page {page_number})" if page_number else ""
        prompt_parts.append(f"Current Sheet: {sheet_title[:160]}{page_label}")
    else:
        prompt_parts.append(f"Academic Topic: {topic_label or 'General biomedical study'}")
    if sheet_context:
        prompt_parts.append(f"Sheet Study Notes:\n{sheet_context[:900]}")
    if history:
        turns = []
        for item in history[-4:]:
            role = "Student" if item.get("role") == "user" else clean_companion
            text = str(item.get("text", "")).strip()[:240]
            if text:
                turns.append(f"{role}: {text}")
        if turns:
            prompt_parts.append("Recent Chat:\n" + "\n".join(turns))
    prompt_parts.append(f"Study Question: {question_text[:600]}")
    prompt_parts.append(
        "Respond in <= 160 words focused on academic exam understanding and clarity."
        if has_sheet_chat
        else "Respond in <= 120 words focused on academic exam understanding."
    )
    prompt = "\n".join(prompt_parts)

    fallback_ar = (
        f"ملخص دراسي سريع حول {topic_label or 'المفهوم'}: "
        "راجع صفحات الشيت المعتمدة وبطاقات المراجعة."
    )
    fallback_en = (
        f"Quick study guide for {topic_label or 'this topic'}: "
        "review your verified sheet pages and Study Companion cards."
    )
    res: GatewayResult = invoke_ai(
        task_type="starmo_chat",
        feature_key="starmo_chat",
        prompt=prompt,
        system_instruction=sys_inst,
        fallback_fn=lambda: {
            "text": deterministic_fallback_text
            or (fallback_ar if language == "ar" else fallback_en)
        },
        operation="generate",
        privacy_class=PRIVACY_PUBLIC_CURRICULUM,
        user_id=str(user.pk),
        prompt_version=PROMPT_VERSION_STARMO_SHEET if has_sheet_chat else PROMPT_VERSION_STARMO,
        required_flag="google_ai_starmo",
    )
    return {
        "reply": str(res.data.get("text", "")),
        "source": res.source,
        "model_id": res.model_id,
        "is_ai_generated": res.source in ("google_ai", "cache"),
        "fallback_reason": res.fallback_reason,
    }


# ---------------------------------------------------------------------------
# 2. Grounded Artifact Generation (Personal Sheet / MCQ-TF / Flashcard)
# ---------------------------------------------------------------------------


def _validate_generated_mcq(payload: dict[str, Any], existing_prompts: set[str]) -> dict[str, Any]:
    """Validate structure, correct option integrity, and duplicate detection for AI MCQs."""
    raw_stem = payload.get("prompt")
    stem = raw_stem.strip() if isinstance(raw_stem, str) else ""
    options = payload.get("options") if isinstance(payload.get("options"), list) else []
    correct_idx = payload.get("correct_index")
    norm_stem = re.sub(r"\s+", " ", stem.lower())
    is_duplicate = bool(norm_stem and norm_stem in existing_prompts)
    valid_options = len(options) >= 2 and all(isinstance(o, str) and o.strip() for o in options)
    if valid_options:
        valid_options = len({o.strip().casefold() for o in options}) == len(options)
    valid_correct = (
        isinstance(correct_idx, int)
        and not isinstance(correct_idx, bool)
        and 0 <= correct_idx < len(options)
    )
    return {
        "has_stem": bool(stem),
        "valid_options": valid_options,
        "valid_correct_index": valid_correct,
        "duplicate_detected": is_duplicate,
        "ready_for_scientific_review": bool(
            stem and valid_options and valid_correct and not is_duplicate
        ),
    }


def generate_grounded_artifact(
    *,
    user: User,
    artifact_type: str,
    concept: CanonicalConcept,
    source_sheet: LearningObject,
    language: str = "en",
    difficulty: str = "medium",
) -> dict[str, Any]:
    """Generate a draft Personal Sheet, Personal MCQ/TF, or Personal Flashcard.

    Enforces:
    - Memory-epoch fencing before saving
    - Approved source provenance (`source_learning_object_id`, `source_version_id`)
    - Strict `validation_status='draft'` quarantine (never auto-published or teacher-authored)
    - Deterministic fallback preserving existing Study Companion cards & verified anchors
    """
    sheet = authorized_sheets(user).filter(pk=source_sheet.pk).first()
    if (
        sheet is None
        or sheet.published_version is None
        or not CanonicalConcept.objects.filter(
            pk=concept.pk, status=CanonicalConcept.Status.PUBLISHED
        ).exists()
    ):
        raise NotFound("Published curriculum source unavailable.")
    version = sheet.published_version
    profile = get_or_create_memory_profile(user)
    epoch_at_start = profile.memory_epoch

    # Gather strictly non-PII curriculum grounding context
    existing_cards = list(
        StudyAssistanceIdea.objects.filter(source_version=version, is_published=True).values(
            "id", "teaser", "question", "explanation", "page"
        )[:5]
    )
    existing_qs = list(
        QuestionVersion.objects.filter(source_learning_object=source_sheet).values_list(
            "prompt", flat=True
        )[:50]
    )
    existing_prompts_norm = {re.sub(r"\s+", " ", str(p).strip().lower()) for p in existing_qs}

    grounding_excerpt = (
        f"Sheet Title: {version.title}\n"
        f"Concept EN: {concept.title_en} | Concept AR: {concept.title_ar}\n"
        f"Domain: {concept.domain}\n"
        + "\n".join(
            f"- Card (p.{c['page']}): {c['teaser']} — {c['explanation'][:180]}"
            for c in existing_cards
        )
    )

    if artifact_type == AIGeneratedArtifact.ArtifactType.PERSONAL_QUESTION:
        schema = {
            "type": "object",
            "properties": {
                "prompt": {"type": "string"},
                "question_type": {"type": "string", "enum": ["mcq", "true_false"]},
                "difficulty": {"type": "string", "enum": ["easy", "medium", "hard"]},
                "options": {"type": "array", "items": {"type": "string"}},
                "correct_index": {"type": "integer"},
                "explanation": {"type": "string"},
            },
            "required": [
                "prompt",
                "question_type",
                "difficulty",
                "options",
                "correct_index",
                "explanation",
            ],
        }
        fallback_payload = {
            "prompt": f"Which statement best describes {concept.title_en} in {version.title}?",
            "question_type": "mcq",
            "difficulty": difficulty,
            "options": [
                f"Core mechanism of {concept.title_en}",
                "Unrelated anatomical structure",
                "Contradictory physiological finding",
                "None of the above",
            ],
            "correct_index": 0,
            "explanation": f"Grounded in verified sheet {version.title} ({concept.title_en}).",
        }
        task_type = "personal_question"
    elif artifact_type == AIGeneratedArtifact.ArtifactType.PERSONAL_FLASHCARD:
        schema = {
            "type": "object",
            "properties": {
                "front": {"type": "string"},
                "back": {"type": "string"},
                "reused_card_ids": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["front", "back"],
        }
        fallback_payload = {
            "front": existing_cards[0]["question"]
            if existing_cards
            else f"Define {concept.title_en}",
            "back": existing_cards[0]["explanation"]
            if existing_cards
            else f"Review {version.title}.",
            "reused_card_ids": [str(c["id"]) for c in existing_cards[:3]],
        }
        task_type = "personal_flashcard"
    else:
        artifact_type = AIGeneratedArtifact.ArtifactType.PERSONAL_SHEET
        schema = {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "key_points": {"type": "array", "items": {"type": "string"}},
                "source_citations": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["title", "key_points", "source_citations"],
        }
        fallback_payload = {
            "title": f"Revision Summary: {concept.title_en}",
            "key_points": [
                f"Verified concept: {concept.title_en} ({concept.title_ar})",
                *[f"p.{c['page']}: {c['teaser']}" for c in existing_cards[:3]],
            ],
            "source_citations": [f"{version.title} (v{version.version_number})"],
        }
        task_type = "personal_sheet"

    res = invoke_ai(
        task_type=task_type,
        feature_key=task_type,
        prompt=(
            f"Generate a strictly grounded {artifact_type} "
            f"(language={language}, difficulty={difficulty}).\n"
            f"Use ONLY the following verified curriculum context:\n{grounding_excerpt}"
        ),
        system_instruction=(
            "Generate academic study material strictly grounded in the curriculum context. "
            "Do not invent medical claims or clinical advice. Return strict JSON."
        ),
        json_schema=schema,
        fallback_fn=lambda: {"structured": fallback_payload},
        operation="structured",
        privacy_class=PRIVACY_PUBLIC_CURRICULUM,
        user_id=str(user.pk),
        prompt_version=PROMPT_VERSION_GEN,
        required_flag="google_ai_generation",
    )

    payload = (
        res.data.get("structured")
        if isinstance(res.data.get("structured"), dict)
        else fallback_payload
    )
    quality_checks: dict[str, Any] = {
        "has_source_version": True,
        "source_version_number": version.version_number,
        "gateway_source": res.source,
    }
    if artifact_type == AIGeneratedArtifact.ArtifactType.PERSONAL_QUESTION:
        quality_checks.update(_validate_generated_mcq(payload, existing_prompts_norm))

    with transaction.atomic():
        # Reset and account erasure take this same lock. The provider call stays outside it.
        owner = User.objects.select_for_update().filter(pk=user.pk, is_active=True).first()
        current_epoch = (
            LearnerMemoryProfile.objects.filter(user_id=user.pk)
            .values_list("memory_epoch", flat=True)
            .first()
        )
        if owner is None or current_epoch != epoch_at_start:
            return {"discarded": True, "reason": "memory_epoch_changed_during_generation"}
        if (
            not authorized_sheets(owner)
            .filter(pk=source_sheet.pk, published_version_id=version.pk)
            .exists()
        ):
            return {"discarded": True, "reason": "published_source_changed_during_generation"}
        artifact = AIGeneratedArtifact.objects.create(
            owner=owner,
            artifact_type=artifact_type,
            concept=concept,
            source_learning_object_id=source_sheet.pk,
            source_version_id=version.pk,
            academic_node_id=version.academic_node_id,
            language=language,
            model_id=res.model_id,
            prompt_version=PROMPT_VERSION_GEN,
            payload_json=payload,
            validation_status=AIGeneratedArtifact.ValidationStatus.DRAFT,
            quality_checks_json=quality_checks,
            memory_epoch_at_request=epoch_at_start,
            is_ai_generated=res.source in {"google_ai", "cache"},
        )
    return {
        "id": str(artifact.pk),
        "artifact_type": artifact.artifact_type,
        "validation_status": artifact.validation_status,
        "is_ai_generated": artifact.is_ai_generated,
        "model_id": artifact.model_id,
        "prompt_version": artifact.prompt_version,
        "source_learning_object_id": str(source_sheet.pk),
        "source_version_id": str(version.pk),
        "payload": artifact.payload_json,
        "quality_checks": artifact.quality_checks_json,
        "gateway_source": res.source,
        "created_at": artifact.created_at.isoformat(),
    }


# ---------------------------------------------------------------------------
# 3. Active Study & Review Bank Grounded Mistake Explanation
# ---------------------------------------------------------------------------


def explain_concept_mistake(
    *,
    user: User,
    question_version: QuestionVersion,
    language: str = "en",
) -> dict[str, Any]:
    """Explain an academic concept without sending raw student answers or mutating scores."""
    anchors = list(
        ContentAnchor.objects.filter(
            target_type=ContentAnchor.TargetType.QUESTION_VERSION,
            target_id=str(question_version.pk),
            review_status=ContentAnchor.ReviewStatus.APPROVED,
        ).select_related("concept")[:3]
    )
    concept_names = [a.concept.title_en for a in anchors if a.concept_id]
    deterministic_text = (
        question_version.explanation.strip()
        if question_version.explanation
        else f"Review the verified explanation for {', '.join(concept_names) or 'this topic'}."
    )
    prompt = (
        f"Language: {language}\n"
        f"Question Prompt: {question_version.prompt[:500]}\n"
        f"Verified Curriculum Explanation: {deterministic_text[:600]}\n"
        f"Linked Concepts: {', '.join(concept_names) or 'General'}\n"
        "Give a clear 2-3 sentence academic study clarification of why the verified concept holds."
    )
    res = invoke_ai(
        task_type="educational_explanation",
        feature_key="review_explain_mistake",
        prompt=prompt,
        system_instruction=(
            "Provide a brief academic clarification grounded strictly in the verified explanation. "
            "Do not grade, score, or give clinical advice."
        ),
        fallback_fn=lambda: {"text": deterministic_text},
        operation="generate",
        privacy_class=PRIVACY_PUBLIC_CURRICULUM,
        user_id=str(user.pk),
        prompt_version=PROMPT_VERSION_STARMO,
        required_flag="google_ai_gateway",
    )
    return {
        "explanation": str(res.data.get("text", deterministic_text)),
        "concepts": concept_names,
        "source": res.source,
        "model_id": res.model_id,
        "is_ai_generated": res.source in ("google_ai", "cache"),
    }


# ---------------------------------------------------------------------------
# 4. Knowledge Graph Decisions API Concept Mapping & Duplicate Suggestions
# ---------------------------------------------------------------------------


def suggest_concept_mappings_with_decisions_api(
    *,
    source_text: str,
    candidate_concepts: list[CanonicalConcept],
    source_learning_object_id: UUID | None = None,
    academic_node_id: UUID | None = None,
) -> dict[str, Any]:
    """Use Gemini Decision 1 (zero output tokens) to rank concept mapping candidates as DRAFT."""
    if not candidate_concepts:
        return {"suggestions": [], "source": "deterministic_fallback"}

    options = [f"{c.canonical_key}: {c.title_en}" for c in candidate_concepts[:20]]
    # Stable, unambiguous keys even when canonical keys normalize to identical text.
    choices = {f"c_{idx}": c for idx, c in enumerate(candidate_concepts[:20])}
    criteria_map = {
        key: f"{c.title_en} ({c.title_ar})" if c.title_ar else c.title_en
        for key, c in choices.items()
    }
    questions: dict[str, dict[str, Any]] = {
        "best_concept": {
            "type": "choice",
            "instructions": "Which verified canonical concept best matches this curriculum text?",
            "criteria": criteria_map,
        },
        "is_clear_academic": {
            "type": "noul",
            "instructions": (
                "Is this curriculum excerpt scientifically clear, academic, and unambiguous?"
            ),
        },
    }

    def _deterministic_rank() -> dict[str, Any]:
        scored = [
            (
                _lexical_overlap_score(source_text, f"{c.title_en} {c.title_ar} {c.canonical_key}"),
                idx,
            )
            for idx, c in enumerate(candidate_concepts[:20])
        ]
        scored.sort(key=lambda pair: pair[0], reverse=True)
        top_idx = scored[0][1] if scored else 0
        top_score = scored[0][0] if scored else 0.0
        if not top_score or (len(scored) > 1 and top_score == scored[1][0]):
            return {"answers": {}}
        return {
            "answers": {
                "best_concept": {
                    "top_option": f"c_{top_idx}",
                    "confidence": top_score,
                }
            }
        }

    res = invoke_ai(
        task_type="mapping_suggestion",
        feature_key="kg_decisions_mapping",
        prompt=source_text[:2000],
        decision_questions=questions,
        fallback_fn=_deterministic_rank,
        operation="decisions",
        privacy_class=PRIVACY_PUBLIC_CURRICULUM,
        prompt_version=PROMPT_VERSION_DECISIONS,
        required_flag="google_ai_decisions",
    )

    answers = res.data.get("answers", {})
    semantic_check = _validate_decisions_semantics(answers, set(criteria_map.keys()))

    artifact = AIGeneratedArtifact.objects.create(
        artifact_type=AIGeneratedArtifact.ArtifactType.CONCEPT_MAPPING,
        concept=choices.get(semantic_check["top_choice"]),
        source_learning_object_id=source_learning_object_id,
        academic_node_id=academic_node_id,
        language="bilingual",
        model_id=res.model_id,
        prompt_version=PROMPT_VERSION_DECISIONS,
        payload_json={"answers": answers, "candidate_options": options, "criteria": criteria_map},
        validation_status=AIGeneratedArtifact.ValidationStatus.DRAFT,
        quality_checks_json={
            "auto_published": False,
            "gateway_source": res.source,
            **semantic_check,
        },
        is_ai_generated=res.source in {"cache", "google_ai"},
    )
    return {
        "artifact_id": str(artifact.pk),
        "validation_status": artifact.validation_status,
        "auto_published": False,
        "source": res.source,
        "model_id": res.model_id,
        "answers": answers,
        "semantic_validation": semantic_check,
    }


def _validate_decisions_semantics(answers: Any, valid_choice_keys: set[str]) -> dict[str, Any]:
    """Validate Decisions API response semantics & calibrated probabilities before review."""

    def probability(raw: Any) -> float:
        if isinstance(raw, (int, float)) and not isinstance(raw, bool) and 0 <= raw <= 1:
            return float(raw)
        return 0.0

    if not isinstance(answers, dict):
        return {
            "schema_valid": False,
            "top_choice": "",
            "top_confidence": 0.0,
            "requires_manual_review": True,
        }
    best = answers.get("best_concept")
    top_choice = ""
    top_conf = 0.0
    if isinstance(best, dict):
        if isinstance(best.get("choice"), str):
            top_choice = best["choice"]
            top_conf = probability(best.get("probability", best.get("confidence")))
        elif isinstance(best.get("top_option"), str):
            top_choice = best["top_option"]
            top_conf = probability(best.get("confidence"))
        elif isinstance(best.get("probabilities"), dict) and best["probabilities"]:
            ranked = sorted(
                ((str(k), probability(v)) for k, v in best["probabilities"].items()),
                key=lambda item: item[1],
                reverse=True,
            )
            top_choice, top_conf = ranked[0]
    in_criteria = top_choice in valid_choice_keys
    return {
        "schema_valid": in_criteria and top_conf > 0,
        "top_choice": top_choice,
        "top_choice_in_criteria": in_criteria,
        "top_confidence": round(max(0.0, min(1.0, top_conf)), 4),
        "requires_manual_review": (not in_criteria) or (top_conf < 0.65),
    }


# ---------------------------------------------------------------------------
# 5. PostgreSQL-Native Semantic Smart Search (Cohort & Entitlement Isolated)
# ---------------------------------------------------------------------------


def index_content_embedding(
    *,
    target_type: str,
    target_id: str,
    text: str,
    title_preview: str = "",
    academic_node_id: UUID | None = None,
    language: str = "en",
) -> ContentSemanticEmbedding:
    """Compute and upsert a PostgreSQL semantic embedding (with content_hash cache reuse)."""
    content_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
    existing = ContentSemanticEmbedding.objects.filter(
        target_type=target_type,
        target_id=str(target_id),
        content_hash=content_hash,
        dimensions__gt=0,
    ).first()
    if existing is not None:
        return existing

    res = invoke_ai(
        task_type="semantic_embedding",
        feature_key="smart_search_index",
        prompt=text[:4000],
        fallback_fn=lambda: {"vector": [], "dimensions": 0},
        operation="embeddings",
        privacy_class=PRIVACY_PUBLIC_CURRICULUM,
        required_flag="google_ai_embeddings",
    )
    vec = res.data.get("vector") if isinstance(res.data.get("vector"), list) else []
    obj, _ = ContentSemanticEmbedding.objects.update_or_create(
        target_type=target_type,
        target_id=str(target_id),
        model_id=res.model_id,
        defaults={
            "academic_node_id": academic_node_id,
            "title_preview": title_preview[:250],
            "language": language,
            "dimensions": len(vec),
            "vector_json": vec,
            "content_hash": content_hash,
        },
    )
    return obj


def semantic_smart_search(*, user: User, query: str, limit: int = 10) -> dict[str, Any]:
    """Cohort-isolated PostgreSQL hybrid semantic + lexical search across authorized content."""
    clean_q = str(query or "").strip()[:300]
    if not clean_q:
        return {"query": "", "mode": "deterministic_lexical", "items": []}

    # Attempt query embedding via Unified Gateway (falls back cleanly to lexical if OFF/429)
    q_res = invoke_ai(
        task_type="smart_search",
        feature_key="smart_search_query",
        prompt=clean_q,
        fallback_fn=lambda: {"vector": [], "dimensions": 0},
        operation="embeddings",
        privacy_class=PRIVACY_PUBLIC_CURRICULUM,
        user_id=str(user.pk),
        required_flag="google_ai_embeddings",
    )
    q_vec = q_res.data.get("vector") if isinstance(q_res.data.get("vector"), list) else []

    results: list[dict[str, Any]] = []
    if q_vec:
        # Index metadata can outlive an archive, cohort move or unpublish.
        sheets = authorized_sheets(user).order_by()
        concepts = CanonicalConcept.objects.filter(status=CanonicalConcept.Status.PUBLISHED)
        cards = StudyAssistanceIdea.objects.filter(
            is_published=True, source_version_id__in=sheets.values("published_version_id")
        )
        emb_qs = ContentSemanticEmbedding.objects.filter(dimensions=len(q_vec)).filter(
            Q(
                target_type="sheet_version",
                target_id__in=sheets.values(text_id=Cast("pk", TextField())),
            )
            | Q(
                target_type="concept",
                target_id__in=concepts.values(text_id=Cast("pk", TextField())),
            )
            | Q(
                target_type="companion_card",
                target_id__in=cards.values(text_id=Cast("pk", TextField())),
            )
            | Q(
                target_type="question_version",
                target_id__in=authorized_question_versions(user).values(
                    text_id=Cast("pk", TextField())
                ),
            )
        )
        for row in emb_qs[:500]:
            sim = _cosine_similarity(q_vec, row.vector_json)
            lex = _lexical_overlap_score(clean_q, row.title_preview)
            score = round(0.75 * sim + 0.25 * lex, 4)
            if score > 0.15:
                results.append(
                    {
                        "target_type": row.target_type,
                        "target_id": row.target_id,
                        "title": row.title_preview,
                        "score": score,
                        "match_mode": "semantic_hybrid",
                    }
                )

    # Deterministic lexical fallback/supplement over authorized sheets & published concepts
    if len(results) < limit:
        seen_ids = {(r["target_type"], r["target_id"]) for r in results}
        sheet_qs = LearningObjectVersion.objects.filter(
            pk__in=authorized_sheets(user).order_by().values("published_version_id")
        )
        for sv in sheet_qs.filter(title__icontains=clean_q)[:limit]:
            key = ("sheet_version", str(sv.learning_object_id))
            if key not in seen_ids:
                seen_ids.add(key)
                results.append(
                    {
                        "target_type": "sheet_version",
                        "target_id": str(sv.learning_object_id),
                        "title": sv.title,
                        "score": max(0.5, _lexical_overlap_score(clean_q, sv.title)),
                        "match_mode": "deterministic_lexical",
                    }
                )
        for c in CanonicalConcept.objects.filter(status=CanonicalConcept.Status.PUBLISHED).filter(
            Q(title_en__icontains=clean_q) | Q(title_ar__icontains=clean_q)
        )[:limit]:
            key = ("concept", str(c.pk))
            if key not in seen_ids:
                seen_ids.add(key)
                results.append(
                    {
                        "target_type": "concept",
                        "target_id": str(c.pk),
                        "title": f"{c.title_en} — {c.title_ar}",
                        "score": max(
                            0.5, _lexical_overlap_score(clean_q, f"{c.title_en} {c.title_ar}")
                        ),
                        "match_mode": "deterministic_lexical",
                    }
                )

    results.sort(key=lambda item: item["score"], reverse=True)
    return {
        "query": clean_q,
        "mode": "semantic_hybrid" if q_vec else "deterministic_lexical",
        "model_id": q_res.model_id if q_vec else "deterministic",
        "items": results[: max(1, min(limit, 25))],
    }
